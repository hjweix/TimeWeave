use crate::{error::AppError, task_core, task_store};
use rusqlite::Connection;
use std::{
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};
use tauri::{AppHandle, Manager};
use uuid::Uuid;
pub(crate) const SCHEMA_VERSION: i64 = task_core::FORMAT_VERSION;
pub struct Database {
    conn: Mutex<Connection>,
    path: PathBuf,
    sync_lock: Mutex<()>,
}
fn configure(conn: &Connection) -> Result<(), AppError> {
    task_core::validate_format(conn)?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    Ok(())
}
impl Database {
    pub fn open(app: &AppHandle) -> Result<Self, AppError> {
        let dir = if let Some(dir) = std::env::var_os("TIMEWEAVE_DATA_DIR") {
            PathBuf::from(dir)
        } else {
            let base = app
                .path()
                .app_data_dir()
                .map_err(|e| AppError::validation(e.to_string()))?;
            if cfg!(debug_assertions) {
                base.join("development")
            } else {
                base
            }
        };
        let store = task_store::open(&dir)?;
        Ok(Self {
            conn: Mutex::new(store.connection),
            path: store.path,
            sync_lock: Mutex::new(()),
        })
    }
    pub fn path(&self) -> &PathBuf {
        &self.path
    }
    pub fn conn(&self) -> Result<MutexGuard<'_, Connection>, AppError> {
        self.conn
            .lock()
            .map_err(|_| AppError::validation("数据库锁异常。"))
    }
    pub fn sync_lock(&self) -> Result<MutexGuard<'_, ()>, AppError> {
        self.sync_lock
            .lock()
            .map_err(|_| AppError::validation("同步锁异常。"))
    }
    pub fn replace_database(&self, snapshot: &Path) -> Result<PathBuf, AppError> {
        let source =
            Connection::open_with_flags(snapshot, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        task_core::validate_format(&source)?;
        let nonce = Uuid::new_v4();
        let tmp = self.path.with_file_name(format!("tasks-import-{nonce}.db"));
        source.execute("VACUUM INTO ?1", [tmp.to_string_lossy().as_ref()])?;
        drop(source);
        let candidate = Connection::open(&tmp)?;
        task_core::validate_format(&candidate)?;
        drop(candidate);
        let backup = self
            .path
            .with_file_name(format!("tasks-before-import-{nonce}.db"));
        let mut guard = self.conn()?;
        if let Err(error) = guard.execute("VACUUM INTO ?1", [backup.to_string_lossy().as_ref()]) {
            let _ = std::fs::remove_file(&tmp);
            return Err(error.into());
        }
        guard.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")?;
        let placeholder = Connection::open_in_memory()?;
        let old = std::mem::replace(&mut *guard, placeholder);
        drop(old);
        if let Err(error) = std::fs::rename(&tmp, &self.path) {
            let conn = Connection::open(&self.path)?;
            configure(&conn)?;
            *guard = conn;
            let _ = std::fs::remove_file(&tmp);
            return Err(error.into());
        }
        let opened = (|| {
            let conn = Connection::open(&self.path)?;
            configure(&conn)?;
            Ok::<_, AppError>(conn)
        })();
        match opened {
            Ok(conn) => {
                *guard = conn;
                Ok(backup)
            }
            Err(error) => {
                std::fs::copy(&backup, &self.path)?;
                let conn = Connection::open(&self.path)?;
                configure(&conn)?;
                *guard = conn;
                Err(error)
            }
        }
    }
}
#[cfg(test)]
pub fn in_memory_connection() -> Connection {
    let mut conn = Connection::open_in_memory().unwrap();
    task_core::initialize(&mut conn).unwrap();
    conn
}
#[cfg(test)]
pub fn test_database(path: &Path) -> Result<Database, AppError> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut conn = Connection::open(path)?;
    task_core::initialize(&mut conn)?;
    configure(&conn)?;
    Ok(Database {
        conn: Mutex::new(conn),
        path: path.into(),
        sync_lock: Mutex::new(()),
    })
}
