//! Free iCloud Drive snapshot sync.
//!
//! The local SQLite database stays untouched. On every meaningful change a
//! consistent single-file snapshot (`VACUUM INTO`) is written to the user's
//! iCloud Drive `TimeWeave/` folder together with `sync-meta.json`. The
//! background loop polls the remote metadata and imports newer snapshots,
//! always backing up the local database first. Conflict policy is
//! last-writer-wins with a `.conflict-<timestamp>` backup on the local side.

use std::{
    cmp::Ordering,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    thread,
    time::Duration,
};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    db::{Database, SCHEMA_VERSION},
    error::AppError,
    models::IcloudStatus,
    repository,
};

const SYNC_INTERVAL: Duration = Duration::from_secs(5);
const REMOTE_SUBDIR: &str = crate::task_core::SYNC_DIRECTORY;
const META_FILE: &str = "sync-meta.json";
const SNAPSHOT_FILE: &str = "timeweave-sync.db";
const PREF_ENABLED: &str = "icloud_enabled";
const PREF_LAST_SYNCED: &str = "icloud_last_synced_at";
const PREF_LAST_IMPORTED: &str = "icloud_last_imported_at";
const PREF_LAST_ERROR: &str = "icloud_last_error";
const PREF_PUSHED_FINGERPRINT: &str = "icloud_pushed_fingerprint";
const PREF_SNAPSHOT_META: &str = "icloud_snapshot_meta";
const PREF_AGENT_API_KEY: &str = "agent_llm_api_key";
const PREF_AGENT_API_KEY_STATUS: &str = "agent_api_key_status";

/// Emitted to the frontend after a snapshot import replaces the local database.
pub const ICLOUD_IMPORTED_EVENT: &str = "icloud://imported";

/// How long a computed fingerprint may be reused.
///
/// The background loop ticks every `SYNC_INTERVAL`, and the frontend can also
/// ask for an immediate sync when the window regains focus. Without a cache,
/// every one of those triggers re-hashes the whole database. The cache is
/// keyed on SQLite's `total_changes` counter, so it can only ever be reused
/// while the database has not been written to at all.
const FINGERPRINT_CACHE_TTL: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SyncMeta {
    version: i64,
    updated_at: String,
    schema_version: i64,
    #[serde(default)]
    snapshot_fingerprint: Option<String>,
}

struct TemporaryFile(PathBuf);

impl Drop for TemporaryFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn utc_now() -> String {
    chrono::Utc::now()
        .to_rfc3339_opts(chrono::SecondsFormat::Nanos, true)
        .to_string()
}

/// Resolves the remote directory. An environment override is honored first so
/// tests (and power users) can point sync at any folder; on macOS the default
/// is the user-visible iCloud Drive `TimeWeave/` directory.
fn resolve_remote_dir(create: bool) -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("TIMEWEAVE_ICLOUD_DIR") {
        let path = PathBuf::from(dir).join("tasks-v1");
        if create {
            let _ = fs::create_dir_all(&path);
        }
        return Some(path);
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME")?;
        let base = PathBuf::from(home).join("Library/Mobile Documents/com~apple~CloudDocs");
        if !base.is_dir() {
            return None;
        }
        let dir = base.join(REMOTE_SUBDIR);
        if create {
            let _ = fs::create_dir_all(&dir);
        }
        Some(dir)
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

fn remote_unavailable_reason() -> String {
    if std::env::var_os("TIMEWEAVE_ICLOUD_DIR").is_some() {
        "iCloud 目录不可用".into()
    } else {
        #[cfg(target_os = "macos")]
        {
            "未登录 iCloud 或未开启 iCloud Drive".into()
        }
        #[cfg(not(target_os = "macos"))]
        {
            "iCloud 同步仅在 macOS 上可用".into()
        }
    }
}

/// Cheap change detector over the tables that should drive a snapshot push.
/// Sync-control preferences are excluded so writing sync bookkeeping itself
/// never looks like a user change.
fn fingerprint(conn: &Connection) -> Result<String, AppError> {
    let mut hash = StableFingerprint::new();
    let queries = [
        ("projects", "SELECT * FROM projects ORDER BY id"),
        ("task_definitions", "SELECT * FROM task_definitions ORDER BY id"),
        ("task_instances", "SELECT * FROM task_instances ORDER BY id"),
        ("time_fragments", "SELECT * FROM time_fragments ORDER BY id"),
        ("repeat_rules", "SELECT * FROM repeat_rules ORDER BY id"),
        ("task_tags", "SELECT * FROM task_tags ORDER BY task_id,tag"),
        ("split_snapshots", "SELECT * FROM split_snapshots ORDER BY id"),
        ("preferences", "SELECT key,value FROM preferences WHERE key NOT LIKE 'icloud_%' AND key NOT IN ('agent_llm_api_key','agent_api_key_status','dock_icon_hidden') ORDER BY key"),
    ];
    for (table, sql) in queries {
        hash.field(table.as_bytes());
        let mut statement = conn.prepare(sql)?;
        let column_count = statement.column_count();
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            hash.field(b"row");
            for index in 0..column_count {
                use rusqlite::types::ValueRef;
                match row.get_ref(index)? {
                    ValueRef::Null => hash.field(b"null"),
                    ValueRef::Integer(value) => {
                        hash.field(b"integer");
                        hash.field(&value.to_be_bytes());
                    }
                    ValueRef::Real(value) => {
                        hash.field(b"real");
                        hash.field(&value.to_bits().to_be_bytes());
                    }
                    ValueRef::Text(value) => {
                        hash.field(b"text");
                        hash.field(value);
                    }
                    ValueRef::Blob(value) => {
                        hash.field(b"blob");
                        hash.field(value);
                    }
                }
            }
        }
    }
    Ok(hash.finish())
}

/// Counts how many times the whole database was actually hashed.
///
/// Only used by tests, to prove that redundant sync triggers reuse the cached
/// fingerprint instead of re-hashing every table.
#[cfg(test)]
static FINGERPRINT_COMPUTATIONS: std::sync::Mutex<std::collections::BTreeMap<String, usize>> =
    std::sync::Mutex::new(std::collections::BTreeMap::new());

#[cfg(test)]
fn fingerprint_computations(conn: &Connection) -> usize {
    let counter = FINGERPRINT_COMPUTATIONS.lock().expect("counter lock");
    counter.get(&database_identity(conn)).copied().unwrap_or(0)
}

#[cfg(test)]
fn reset_fingerprint_computations(conn: &Connection) {
    let mut counter = FINGERPRINT_COMPUTATIONS.lock().expect("counter lock");
    counter.insert(database_identity(conn), 0);
}

/// Stable FNV-1a 128-bit digest. Length-prefixing each value keeps the stream
/// unambiguous across row and column boundaries without retaining table data.
struct StableFingerprint(u128);

impl StableFingerprint {
    fn new() -> Self {
        Self(0x6c62272e07bb014262b821756295c58d)
    }

    fn field(&mut self, value: &[u8]) {
        const PRIME: u128 = 0x0000000001000000000000000000013b;
        for byte in (value.len() as u64)
            .to_be_bytes()
            .into_iter()
            .chain(value.iter().copied())
        {
            self.0 ^= u128::from(byte);
            self.0 = self.0.wrapping_mul(PRIME);
        }
    }

    fn finish(self) -> String {
        format!("{:032x}", self.0)
    }
}

fn local_has_data(conn: &Connection) -> Result<bool, AppError> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM task_definitions", [], |row| {
        row.get(0)
    })?;
    Ok(count > 0)
}

/// A previously computed fingerprint together with the database state it was
/// computed from.
#[derive(Clone)]
struct FingerprintCacheEntry {
    fingerprint: String,
    /// Identifies the database the fingerprint was computed from.
    ///
    /// `total_changes` alone is not enough: the counter is per connection,
    /// so two different databases can report the same value and one could
    /// serve the other's fingerprint.
    database: String,
    /// SQLite's `total_changes` counter when the fingerprint was computed.
    changes: u64,
    computed_at: std::time::Instant,
}

/// Caches the most recent database fingerprint.
///
/// The cache is process-global because the sync loop, the manual "立即同步"
/// command and the import path all share the same database. It is only ever
/// reused when the database has not been written to since the fingerprint was
/// computed, so a stale fingerprint can never be mistaken for a fresh one.
static FINGERPRINT_CACHE: Mutex<Option<FingerprintCacheEntry>> = Mutex::new(None);

/// Returns the fingerprint of the given database, reusing a cached value when
/// the database has not changed since it was computed.
///
/// The cache exists to remove redundant whole-database hashing: the 5 second
/// background tick and the focus-triggered manual sync would otherwise both
/// hash the entire database in the same window. It never changes what the
/// fingerprint *is* — only how often it is recomputed.
fn fingerprint_cached(conn: &Connection) -> Result<String, AppError> {
    let changes = conn.total_changes();
    let database = database_identity(conn);
    if let Ok(cache) = FINGERPRINT_CACHE.lock() {
        if let Some(entry) = cache.as_ref() {
            if entry.database == database
                && entry.changes == changes
                && entry.computed_at.elapsed() < FINGERPRINT_CACHE_TTL
            {
                return Ok(entry.fingerprint.clone());
            }
        }
    }

    #[cfg(test)]
    {
        let mut counter = FINGERPRINT_COMPUTATIONS.lock().expect("counter lock");
        *counter.entry(database.clone()).or_insert(0) += 1;
    }
    let fingerprint = fingerprint(conn)?;
    if let Ok(mut cache) = FINGERPRINT_CACHE.lock() {
        *cache = Some(FingerprintCacheEntry {
            fingerprint: fingerprint.clone(),
            database,
            changes,
            computed_at: std::time::Instant::now(),
        });
    }
    Ok(fingerprint)
}

/// Identifies the database a connection is attached to.
///
/// The file path is stable for the lifetime of the app. An in-memory
/// database has no path, so it falls back to a marker that never matches a
/// real database.
fn database_identity(conn: &Connection) -> String {
    conn.path()
        .map(|path| path.to_string())
        .unwrap_or_else(|| format!("memory:{:p}", conn as *const Connection))
}

/// Drops the cached fingerprint.
///
/// The database file is replaced wholesale by an import, so the cached
/// `total_changes` counter no longer describes the live connection.
fn invalidate_fingerprint_cache() {
    if let Ok(mut cache) = FINGERPRINT_CACHE.lock() {
        *cache = None;
    }
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let file_name = path
        .file_name()
        .ok_or_else(|| AppError::validation("同步文件路径缺少文件名"))?
        .to_string_lossy();
    let tmp =
        TemporaryFile(path.with_file_name(format!(".{file_name}-{}.tmp", uuid::Uuid::new_v4())));
    fs::write(&tmp.0, bytes)?;
    fs::rename(&tmp.0, path)?;
    Ok(())
}

fn read_sidecar_meta(remote: &Path) -> Result<Option<SyncMeta>, AppError> {
    let path = remote.join(META_FILE);
    if !path.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&path)?;
    let meta: SyncMeta = serde_json::from_slice(&bytes)
        .map_err(|e| AppError::validation(format!("sync-meta.json 无法解析: {e}")))?;
    Ok(Some(meta))
}

fn read_remote_meta(remote: &Path) -> Result<Option<SyncMeta>, AppError> {
    let snapshot = remote.join(SNAPSHOT_FILE);
    let embedded = if snapshot.exists() {
        let conn = Connection::open(&snapshot)?;
        repository::get_pref(&conn, PREF_SNAPSHOT_META)?
            .map(|serialized| {
                serde_json::from_str(&serialized)
                    .map_err(|e| AppError::validation(format!("同步快照元数据无法解析: {e}")))
            })
            .transpose()?
    } else {
        None
    };

    let Some(embedded) = embedded else {
        return sidecar_with_derived_fingerprint(remote, read_sidecar_meta(remote)?);
    };
    let Some(sidecar) = read_sidecar_meta(remote)? else {
        return Ok(Some(embedded));
    };

    if sidecar.snapshot_fingerprint.is_none()
        && compare_sync_timestamps(&sidecar.updated_at, &embedded.updated_at) == Ordering::Less
    {
        return Ok(Some(embedded));
    }

    let sidecar = if sidecar.snapshot_fingerprint.is_none() {
        let Some(sidecar) = sidecar_with_derived_fingerprint(remote, Some(sidecar))? else {
            return Ok(Some(embedded));
        };
        sidecar
    } else {
        sidecar
    };

    // Older clients preserve unknown app preferences when rewriting the
    // database. Compare both records so their newer sidecar can supersede a
    // stale embedded marker; new clients still prefer the atomic snapshot when
    // its sidecar arrives out of order.
    if compare_sync_versions(
        &sidecar,
        Some(&embedded.updated_at),
        embedded.snapshot_fingerprint.as_deref(),
    ) == Ordering::Greater
    {
        Ok(Some(sidecar))
    } else {
        Ok(Some(embedded))
    }
}

fn sidecar_with_derived_fingerprint(
    remote: &Path,
    meta: Option<SyncMeta>,
) -> Result<Option<SyncMeta>, AppError> {
    let Some(meta) = meta else {
        return Ok(None);
    };
    if meta.snapshot_fingerprint.is_some() {
        return Ok(Some(meta));
    }
    let snapshot = remote.join(SNAPSHOT_FILE);
    let snapshot_fingerprint = if snapshot.exists() {
        Some(fingerprint(&Connection::open(snapshot)?)?)
    } else {
        None
    };
    Ok(Some(SyncMeta {
        snapshot_fingerprint,
        ..meta
    }))
}

fn compare_sync_timestamps(remote: &str, local: &str) -> Ordering {
    match (
        chrono::DateTime::parse_from_rfc3339(remote),
        chrono::DateTime::parse_from_rfc3339(local),
    ) {
        (Ok(remote_time), Ok(local_time)) => {
            let mixed_precision = remote.contains('.') != local.contains('.');
            if mixed_precision && remote_time.timestamp() == local_time.timestamp() {
                Ordering::Equal
            } else {
                remote_time.cmp(&local_time)
            }
        }
        _ => remote.cmp(local),
    }
}

fn compare_sync_versions(
    remote: &SyncMeta,
    local_updated_at: Option<&str>,
    local_fingerprint: Option<&str>,
) -> Ordering {
    let Some(local_updated_at) = local_updated_at else {
        return Ordering::Greater;
    };

    let time_order = compare_sync_timestamps(&remote.updated_at, local_updated_at);
    if time_order != Ordering::Equal {
        return time_order;
    }

    remote
        .snapshot_fingerprint
        .as_deref()
        .unwrap_or_default()
        .cmp(local_fingerprint.unwrap_or_default())
}

fn remote_snapshot_is_empty(remote: &Path) -> bool {
    let Ok(conn) = Connection::open(remote.join(SNAPSHOT_FILE)) else {
        return false;
    };
    conn.query_row("SELECT COUNT(*) FROM task_definitions", [], |row| {
        row.get::<_, i64>(0)
    })
    .map(|count| count == 0)
    .unwrap_or(false)
}

/// Removes device-local credentials from a consistent SQLite snapshot before
/// it is moved into iCloud Drive. `VACUUM` leaves a self-contained main file so
/// no journal/WAL sidecar is required by the remote copy.
fn scrub_private_preferences(snapshot: &Path) -> Result<(), AppError> {
    let conn = Connection::open(snapshot)?;
    conn.execute(
        "DELETE FROM preferences WHERE key = ?1",
        [PREF_AGENT_API_KEY],
    )?;
    conn.execute(
        "DELETE FROM preferences WHERE key = ?1",
        [PREF_AGENT_API_KEY_STATUS],
    )?;
    // The Dock icon choice describes this Mac, so it must not travel to the
    // other device.
    conn.execute(
        "DELETE FROM preferences WHERE key = ?1",
        [repository::PREF_DOCK_ICON_HIDDEN],
    )?;
    conn.execute("DELETE FROM task_operations", [])?;
    conn.execute("DELETE FROM task_proposals", [])?;
    conn.execute_batch("VACUUM;")?;
    Ok(())
}

/// Writes a self-describing snapshot and compatibility sidecar to `remote`,
/// then records the fingerprint of the exact business data in that snapshot.
fn push_local(db: &Database, remote: &Path) -> Result<(), AppError> {
    push_local_with_interleaves(db, remote, || {}, || {})
}

#[cfg(test)]
fn push_local_with_interleave<F>(
    db: &Database,
    remote: &Path,
    after_snapshot_ready: F,
) -> Result<(), AppError>
where
    F: FnOnce(),
{
    push_local_with_interleaves(db, remote, after_snapshot_ready, || {})
}

fn push_local_with_interleaves<F, G>(
    db: &Database,
    remote: &Path,
    after_snapshot_ready: F,
    after_snapshot_published: G,
) -> Result<(), AppError>
where
    F: FnOnce(),
    G: FnOnce(),
{
    let now = utc_now();
    // Each process stages independently. A fixed path lets another device or
    // app instance remove this snapshot between VACUUM INTO and publication.
    let snapshot_tmp =
        TemporaryFile(remote.join(format!("timeweave-sync-{}.tmp.db", uuid::Uuid::new_v4())));
    let snapshot = remote.join(SNAPSHOT_FILE);
    {
        let conn = db.conn()?;
        conn.execute(
            "VACUUM INTO ?1",
            [snapshot_tmp.0.to_string_lossy().to_string()],
        )?;
    }
    scrub_private_preferences(&snapshot_tmp.0)?;
    let snapshot_fp = {
        let snapshot_conn = Connection::open(&snapshot_tmp.0)?;
        fingerprint(&snapshot_conn)?
    };
    let meta = SyncMeta {
        version: 1,
        updated_at: now.clone(),
        schema_version: SCHEMA_VERSION,
        snapshot_fingerprint: Some(snapshot_fp.clone()),
    };
    {
        let snapshot_conn = Connection::open(&snapshot_tmp.0)?;
        let serialized = serde_json::to_string(&meta).map_err(AppError::Json)?;
        repository::set_pref(&snapshot_conn, PREF_SNAPSHOT_META, &serialized)?;
    }
    after_snapshot_ready();
    fs::rename(&snapshot_tmp.0, &snapshot)?;
    after_snapshot_published();

    write_atomic(
        &remote.join(META_FILE),
        &serde_json::to_vec_pretty(&meta).map_err(AppError::Json)?,
    )?;

    let conn = db.conn()?;
    repository::set_pref(&conn, PREF_LAST_SYNCED, &now)?;
    repository::set_pref(&conn, PREF_LAST_ERROR, "")?;
    repository::set_pref(&conn, PREF_PUSHED_FINGERPRINT, &snapshot_fp)?;
    Ok(())
}

/// Imports a newer remote snapshot: backs up the local database, swaps the
/// connection, re-applies the schema, and records bookkeeping.
fn import_remote(
    db: &Database,
    remote: &Path,
    meta: &SyncMeta,
    app: Option<&AppHandle>,
) -> Result<(), AppError> {
    if let Some(expected) = &meta.snapshot_fingerprint {
        let remote_conn = Connection::open(remote.join(SNAPSHOT_FILE))?;
        let actual = fingerprint(&remote_conn)?;
        if expected != &actual {
            return Err(AppError::validation(
                "iCloud 快照版本不完整，已保留本机数据并等待下一次同步",
            ));
        }
    }
    // The Dock icon choice is device-local, so it survives the import.
    let local_dock_icon_hidden = {
        let conn = db.conn()?;
        repository::get_pref(&conn, repository::PREF_DOCK_ICON_HIDDEN)?
    };
    db.replace_database(&remote.join(SNAPSHOT_FILE))?;
    // The database file was replaced wholesale, so the cached fingerprint no
    // longer describes the live connection.
    invalidate_fingerprint_cache();
    let conn = db.conn()?;
    // Old remote snapshots may still contain a credential. Always remove it,
    // then restore only the current device's local value.
    conn.execute(
        "DELETE FROM preferences WHERE key = ?1",
        [PREF_AGENT_API_KEY],
    )?;
    conn.execute(
        "DELETE FROM preferences WHERE key = ?1",
        [PREF_AGENT_API_KEY_STATUS],
    )?;
    if let Some(value) = local_dock_icon_hidden {
        repository::set_pref(&conn, repository::PREF_DOCK_ICON_HIDDEN, &value)?;
    }
    repository::set_pref(&conn, PREF_LAST_SYNCED, &meta.updated_at)?;
    repository::set_pref(&conn, PREF_LAST_IMPORTED, &utc_now())?;
    repository::set_pref(&conn, PREF_LAST_ERROR, "")?;
    let fp = fingerprint_cached(&conn)?;
    repository::set_pref(&conn, PREF_PUSHED_FINGERPRINT, &fp)?;
    drop(conn);
    if let Some(app) = app {
        let _ = app.emit(ICLOUD_IMPORTED_EVENT, ());
    }
    Ok(())
}

fn tick_with_dir(
    db: &Database,
    remote: Option<PathBuf>,
    app: Option<&AppHandle>,
) -> Result<(), AppError> {
    let _lock = db.sync_lock()?;
    let conn = db.conn()?;
    let enabled = repository::get_pref(&conn, PREF_ENABLED)?
        .map(|value| value == "true")
        .unwrap_or(false);
    if !enabled {
        return Ok(());
    }
    let last_synced = repository::get_pref(&conn, PREF_LAST_SYNCED)?;
    let pushed_fp = repository::get_pref(&conn, PREF_PUSHED_FINGERPRINT)?;
    let local_fp = fingerprint_cached(&conn)?;
    let has_local_data = local_has_data(&conn)?;
    drop(conn);

    let Some(remote) = remote else {
        return Ok(());
    };
    let remote_meta = read_remote_meta(&remote)?;
    let remote_version_order = remote_meta
        .as_ref()
        .map(|meta| compare_sync_versions(meta, last_synced.as_deref(), pushed_fp.as_deref()));
    let remote_newer = remote_version_order == Some(Ordering::Greater);

    if remote_newer {
        if let Some(meta) = &remote_meta {
            // First-sync guard: never let an empty remote snapshot clobber
            // local data on a machine that has never synced before.
            let first_sync_guard =
                last_synced.is_none() && has_local_data && remote_snapshot_is_empty(&remote);
            if first_sync_guard {
                push_local(db, &remote)?;
            } else {
                import_remote(db, &remote, meta, app)?;
            }
        }
    } else if pushed_fp.as_deref() != Some(local_fp.as_str())
        || remote_version_order == Some(Ordering::Less)
    {
        push_local(db, &remote)?;
    }
    Ok(())
}

fn record_sync_error(db: &Database, error: &AppError) {
    if let Ok(conn) = db.conn() {
        let _ = repository::set_pref(&conn, PREF_LAST_ERROR, &error.to_string());
    }
}

fn tick_with_dir_recording_error(
    db: &Database,
    remote: Option<PathBuf>,
    app: Option<&AppHandle>,
) -> Result<(), AppError> {
    let result = tick_with_dir(db, remote, app);
    if let Err(error) = &result {
        record_sync_error(db, error);
    }
    result
}

pub fn tick(db: &Database, app: Option<&AppHandle>) -> Result<(), AppError> {
    // Resolve/create the iCloud directory only after explicit opt-in. Merely
    // launching the app or opening Settings must not touch the remote folder.
    let enabled = {
        let conn = db.conn()?;
        repository::get_pref(&conn, PREF_ENABLED)?
            .map(|value| value == "true")
            .unwrap_or(false)
    };
    if !enabled {
        return Ok(());
    }
    tick_with_dir_recording_error(db, resolve_remote_dir(true), app)
}

pub fn status(db: &Database) -> Result<IcloudStatus, AppError> {
    let conn = db.conn()?;
    let enabled = repository::get_pref(&conn, PREF_ENABLED)?
        .map(|value| value == "true")
        .unwrap_or(false);
    let last_synced_at = repository::get_pref(&conn, PREF_LAST_SYNCED)?;
    let last_imported_at = repository::get_pref(&conn, PREF_LAST_IMPORTED)?;
    let last_error = repository::get_pref(&conn, PREF_LAST_ERROR)?.filter(|s| !s.is_empty());
    drop(conn);

    let remote = resolve_remote_dir(false);
    let state = if last_error.is_some() {
        "error"
    } else if last_synced_at.is_some() {
        "synced"
    } else {
        "idle"
    };
    Ok(IcloudStatus {
        enabled,
        available: remote.is_some(),
        reason: if remote.is_none() {
            Some(remote_unavailable_reason())
        } else {
            None
        },
        remote_dir: remote.map(|path| path.to_string_lossy().into_owned()),
        state: state.into(),
        last_synced_at,
        last_imported_at,
        last_error,
    })
}

/// Background loop: runs while the app is open, pushes local changes and
/// imports newer remote snapshots every few seconds.
pub fn spawn(app: AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(SYNC_INTERVAL);
        let database = app.state::<Database>();
        let _ = tick(&database, Some(&app));
    });
}

#[cfg(test)]
mod unified_sync_tests {
    use super::*;
    #[test]
    fn fingerprints_ignore_device_preferences_but_track_task_state() {
        let conn = crate::db::in_memory_connection();
        let before = fingerprint(&conn).unwrap();
        for (key, value) in [
            ("agent_llm_api_key", "test-secret"),
            ("agent_api_key_status", "configured"),
            ("dock_icon_hidden", "true"),
            ("icloud_enabled", "true"),
        ] {
            repository::set_pref(&conn, key, value).unwrap();
        }
        assert_eq!(fingerprint(&conn).unwrap(), before);
        let (_, instance) = crate::task_core::create_task(
            &conn,
            "同步任务",
            2,
            &["工作".into()],
            "2026-11-19T09:00:00",
        )
        .unwrap();
        let pending = fingerprint(&conn).unwrap();
        assert_ne!(pending, before);
        crate::task_core::complete_instance(&conn, &instance.id, true, "2026-11-19T10:00:00")
            .unwrap();
        assert_ne!(fingerprint(&conn).unwrap(), pending);
    }
}
