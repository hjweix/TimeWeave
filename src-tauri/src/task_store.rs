//! File-format boundary for the unified domain. Never upgrades the old file in place.
use crate::{error::AppError, task_core};
use rusqlite::{Connection, OpenFlags};
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub struct TaskStore {
    pub path: PathBuf,
    pub connection: Connection,
}

/// Removes the previous file format. The unified model keeps its data in an
/// independent store, and the project is still in development: the old file
/// only holds test data, so it is deleted instead of being backed up.
fn remove_legacy_store(directory: &Path) {
    for name in ["timeweave.db", "timeweave.db-wal", "timeweave.db-shm"] {
        match std::fs::remove_file(directory.join(name)) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => eprintln!("warning: could not remove legacy {name}: {error}"),
        }
    }
}

/// The caller supplies the resolved app-data directory, never an iCloud path.
pub fn open(directory: &Path) -> Result<TaskStore, AppError> {
    std::fs::create_dir_all(directory)?;
    let path = directory.join(task_core::DATABASE_FILE);
    if path.exists() {
        let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        task_core::migrate_v1_to_v2(&conn)?;
        task_core::validate_format(&conn)?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        return Ok(TaskStore {
            path,
            connection: conn,
        });
    }
    remove_legacy_store(directory);
    let tmp = directory.join(format!("tasks-initialize-{}.db", Uuid::new_v4()));
    let result = (|| -> Result<(), AppError> {
        let mut conn = Connection::open(&tmp)?;
        task_core::initialize(&mut conn)?;
        drop(conn);
        // Publish atomically without overwriting a concurrently initialized store.
        std::fs::hard_link(&tmp, &path)?;
        Ok(())
    })();
    let _ = std::fs::remove_file(&tmp);
    result?;
    open(directory)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn directory() -> PathBuf {
        let p = std::env::temp_dir().join(format!("timeweave-core-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&p).unwrap();
        p
    }
    #[test]
    fn fresh_store_removes_the_legacy_files() {
        let dir = directory();
        let old = Connection::open(dir.join("timeweave.db")).unwrap();
        old.pragma_update(None, "journal_mode", "WAL").unwrap();
        old.execute_batch("CREATE TABLE legacy(value TEXT);INSERT INTO legacy VALUES ('preserved');PRAGMA user_version=11;").unwrap();
        let store = open(&dir).unwrap();
        assert!(task_core::inbox_instances(&store.connection)
            .unwrap()
            .is_empty());
        drop(store);
        drop(old);
        assert!(!dir.join("timeweave.db").exists());
        assert!(!dir.join("timeweave.db-wal").exists());
        assert!(!dir.join("timeweave.db-shm").exists());
        assert!(!dir.join("legacy-backups").exists());
        assert!(dir.join(task_core::DATABASE_FILE).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_corrupt_legacy_file_does_not_block_the_new_store() {
        let dir = directory();
        std::fs::write(dir.join("timeweave.db"), b"not a database").unwrap();
        let store = open(&dir).unwrap();
        assert!(task_core::inbox_instances(&store.connection)
            .unwrap()
            .is_empty());
        assert!(!dir.join("timeweave.db").exists());
        assert!(dir.join(task_core::DATABASE_FILE).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn reopening_retains_new_tasks() {
        let dir = directory();
        let mut store = open(&dir).unwrap();
        let (_, i) = task_core::create_task(
            &mut store.connection,
            "persistent",
            0,
            &[],
            "2026-11-19T10:00:00",
        )
        .unwrap();
        drop(store);
        let store = open(&dir).unwrap();
        assert_eq!(
            task_core::inbox_instances(&store.connection).unwrap(),
            vec![i.id]
        );
        drop(store);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
