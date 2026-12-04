use std::{path::Path, sync::Mutex};

use chrono::Local;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use uuid::Uuid;

use crate::error::AppError;

const MAX_TITLE_CHARS: usize = 120;
const MAX_MESSAGE_CHARS: usize = 32_000;

pub struct AgentSessionStore {
    conn: Mutex<Connection>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    pub id: String,
    pub title: String,
    pub engine: String,
    pub created_at: String,
    pub updated_at: String,
    pub message_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMessage {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
}

impl AgentSessionStore {
    pub fn open(path: &Path) -> Result<Self, AppError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS agent_sessions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                engine TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS agent_messages (
                sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                id TEXT NOT NULL UNIQUE,
                session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
                role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
                content TEXT NOT NULL,
                created_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS agent_task_content_access (
                session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
                task_id TEXT NOT NULL,
                granted_at TEXT NOT NULL,
                PRIMARY KEY(session_id, task_id)
             );",
        )?;
        migrate_message_sequence(&conn)?;
        conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_agent_messages_session_created
             ON agent_messages(session_id, sequence);",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn create_session(&self, engine: &str) -> Result<AgentSession, AppError> {
        validate_engine(engine)?;
        let id = Uuid::new_v4().to_string();
        let now = now();
        let conn = self.lock()?;
        conn.execute(
            "INSERT INTO agent_sessions (id,title,engine,created_at,updated_at)
             VALUES (?1,'新对话',?2,?3,?3)",
            params![id, engine, now],
        )?;
        session_by_id(&conn, &id)?.ok_or_else(|| AppError::not_found("Agent session"))
    }

    pub fn list_sessions(&self) -> Result<Vec<AgentSession>, AppError> {
        let conn = self.lock()?;
        let mut statement = conn.prepare(
            "SELECT s.id,s.title,s.engine,s.created_at,s.updated_at,
                    COUNT(m.id) AS message_count
             FROM agent_sessions s LEFT JOIN agent_messages m ON m.session_id=s.id
             GROUP BY s.id ORDER BY s.updated_at DESC,s.id DESC",
        )?;
        let result = statement
            .query_map([], |row| {
                Ok(AgentSession {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    engine: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                    message_count: row.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()
            .map_err(AppError::from);
        result
    }

    pub fn list_messages(&self, session_id: &str) -> Result<Vec<AgentMessage>, AppError> {
        self.query_messages(session_id, false)
    }

    pub fn list_recent_messages(&self, session_id: &str) -> Result<Vec<AgentMessage>, AppError> {
        self.query_messages(session_id, true)
    }

    fn query_messages(
        &self,
        session_id: &str,
        recent_only: bool,
    ) -> Result<Vec<AgentMessage>, AppError> {
        let conn = self.lock()?;
        require_session(&conn, session_id)?;
        let sql = if recent_only {
            "SELECT id,session_id,role,content,created_at FROM (
                 SELECT sequence,id,session_id,role,content,created_at FROM agent_messages
                 WHERE session_id=?1 ORDER BY sequence DESC LIMIT 10
             ) ORDER BY sequence"
        } else {
            "SELECT id,session_id,role,content,created_at FROM agent_messages
             WHERE session_id=?1 ORDER BY sequence"
        };
        let mut statement = conn.prepare(sql)?;
        let result = statement
            .query_map([session_id], |row| {
                Ok(AgentMessage {
                    id: row.get(0)?,
                    session_id: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()
            .map_err(AppError::from);
        result
    }

    pub fn append_message(
        &self,
        session_id: &str,
        role: &str,
        content: &str,
    ) -> Result<AgentMessage, AppError> {
        if !matches!(role, "user" | "assistant") {
            return Err(AppError::validation("Agent 消息角色无效"));
        }
        let content = content.trim();
        if content.is_empty() || content.chars().count() > MAX_MESSAGE_CHARS {
            return Err(AppError::validation(format!(
                "Agent 消息必须为 1 到 {MAX_MESSAGE_CHARS} 个字符"
            )));
        }
        let id = Uuid::new_v4().to_string();
        let now = now();
        let conn = self.lock()?;
        let tx = conn.unchecked_transaction()?;
        let title: Option<String> = tx
            .query_row(
                "SELECT title FROM agent_sessions WHERE id=?1",
                [session_id],
                |row| row.get(0),
            )
            .optional()?;
        let title = title.ok_or_else(|| AppError::not_found("Agent session"))?;
        tx.execute(
            "INSERT INTO agent_messages (id,session_id,role,content,created_at)
             VALUES (?1,?2,?3,?4,?5)",
            params![id, session_id, role, content, now],
        )?;
        if role == "user" && title == "新对话" {
            let first_line = content.lines().next().unwrap_or(content).trim();
            let title: String = first_line.chars().take(MAX_TITLE_CHARS).collect();
            tx.execute(
                "UPDATE agent_sessions SET title=?2,updated_at=?3 WHERE id=?1",
                params![session_id, title, now],
            )?;
        } else {
            tx.execute(
                "UPDATE agent_sessions SET updated_at=?2 WHERE id=?1",
                params![session_id, now],
            )?;
        }
        tx.commit()?;
        Ok(AgentMessage {
            id,
            session_id: session_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            created_at: now,
        })
    }

    pub fn list_task_content_access(&self, session_id: &str) -> Result<Vec<String>, AppError> {
        let conn = self.lock()?;
        require_session(&conn, session_id)?;
        let mut statement = conn.prepare(
            "SELECT task_id FROM agent_task_content_access
             WHERE session_id=?1 ORDER BY task_id",
        )?;
        let rows = statement
            .query_map([session_id], |row| row.get(0))?
            .collect::<Result<Vec<String>, _>>()
            .map_err(AppError::from);
        rows
    }

    pub fn set_task_content_access(
        &self,
        session_id: &str,
        task_id: &str,
        enabled: bool,
    ) -> Result<(), AppError> {
        let task_id = task_id.trim();
        if task_id.is_empty() || task_id.chars().count() > 200 {
            return Err(AppError::validation("任务标识无效"));
        }
        let conn = self.lock()?;
        require_session(&conn, session_id)?;
        if enabled {
            conn.execute(
                "INSERT INTO agent_task_content_access (session_id,task_id,granted_at)
                 VALUES (?1,?2,?3) ON CONFLICT(session_id,task_id)
                 DO UPDATE SET granted_at=excluded.granted_at",
                params![session_id, task_id, now()],
            )?;
        } else {
            conn.execute(
                "DELETE FROM agent_task_content_access WHERE session_id=?1 AND task_id=?2",
                params![session_id, task_id],
            )?;
        }
        Ok(())
    }

    pub fn delete_session(&self, session_id: &str) -> Result<(), AppError> {
        let conn = self.lock()?;
        let changed = conn.execute("DELETE FROM agent_sessions WHERE id=?1", [session_id])?;
        if changed == 0 {
            return Err(AppError::not_found("Agent session"));
        }
        Ok(())
    }

    pub fn clear_history(&self) -> Result<(), AppError> {
        self.lock()?.execute("DELETE FROM agent_sessions", [])?;
        Ok(())
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>, AppError> {
        self.conn
            .lock()
            .map_err(|_| AppError::Validation("Agent session database lock poisoned".into()))
    }
}

fn migrate_message_sequence(conn: &Connection) -> Result<(), AppError> {
    let has_sequence = {
        let mut statement = conn.prepare("PRAGMA table_info(agent_messages)")?;
        let columns = statement
            .query_map([], |row| row.get::<_, String>(1))?
            .collect::<Result<Vec<_>, _>>()?;
        columns.iter().any(|name| name == "sequence")
    };
    if has_sequence {
        return Ok(());
    }
    conn.execute_batch(
        "DROP INDEX IF EXISTS idx_agent_messages_session_created;
         ALTER TABLE agent_messages RENAME TO agent_messages_legacy;
         CREATE TABLE agent_messages (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT,
            id TEXT NOT NULL UNIQUE,
            session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
            role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
            content TEXT NOT NULL,
            created_at TEXT NOT NULL
         );
         INSERT INTO agent_messages (sequence,id,session_id,role,content,created_at)
         SELECT rowid,id,session_id,role,content,created_at
         FROM agent_messages_legacy ORDER BY rowid;
         DROP TABLE agent_messages_legacy;",
    )?;
    Ok(())
}

fn session_by_id(conn: &Connection, id: &str) -> Result<Option<AgentSession>, AppError> {
    conn.query_row(
        "SELECT s.id,s.title,s.engine,s.created_at,s.updated_at,COUNT(m.id)
         FROM agent_sessions s LEFT JOIN agent_messages m ON m.session_id=s.id
         WHERE s.id=?1 GROUP BY s.id",
        [id],
        |row| {
            Ok(AgentSession {
                id: row.get(0)?,
                title: row.get(1)?,
                engine: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
                message_count: row.get(5)?,
            })
        },
    )
    .optional()
    .map_err(AppError::from)
}

fn require_session(conn: &Connection, id: &str) -> Result<(), AppError> {
    let exists = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_sessions WHERE id=?1)",
        [id],
        |row| row.get::<_, bool>(0),
    )?;
    if exists {
        Ok(())
    } else {
        Err(AppError::not_found("Agent session"))
    }
}

fn validate_engine(engine: &str) -> Result<(), AppError> {
    if matches!(
        engine,
        "local-keyword" | "openai-compatible" | "anthropic" | "ollama" | "claude-code" | "codex"
    ) {
        Ok(())
    } else {
        Err(AppError::validation("Agent engine is not supported"))
    }
}

fn now() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S%.3f").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (std::path::PathBuf, AgentSessionStore) {
        let path = std::env::temp_dir().join(format!("timeweave-agent-test-{}.db", Uuid::new_v4()));
        let store = AgentSessionStore::open(&path).unwrap();
        (path, store)
    }

    fn remove_database(path: &Path) {
        let _ = std::fs::remove_file(path);
        for suffix in ["-wal", "-shm"] {
            let _ = std::fs::remove_file(Path::new(&format!("{}{}", path.display(), suffix)));
        }
    }

    #[test]
    fn sessions_and_messages_survive_reopen_and_keep_engine_identity() {
        let (path, store) = store();
        let session = store.create_session("anthropic").unwrap();
        store
            .append_message(&session.id, "user", "查一下明天的安排")
            .unwrap();
        store
            .append_message(&session.id, "assistant", "明天目前有 2 项安排。")
            .unwrap();
        drop(store);

        let reopened = AgentSessionStore::open(&path).unwrap();
        let sessions = reopened.list_sessions().unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].engine, "anthropic");
        assert_eq!(sessions[0].title, "查一下明天的安排");
        assert_eq!(sessions[0].message_count, 2);
        assert_eq!(reopened.list_messages(&sessions[0].id).unwrap().len(), 2);
        drop(reopened);
        remove_database(&path);
    }

    #[test]
    fn clear_history_removes_sessions_and_cascades_messages() {
        let (path, store) = store();
        let session = store.create_session("local-keyword").unwrap();
        store
            .append_message(&session.id, "user", "今天有什么安排？")
            .unwrap();
        store.clear_history().unwrap();
        assert!(store.list_sessions().unwrap().is_empty());
        assert!(store.list_messages(&session.id).is_err());
        drop(store);
        remove_database(&path);
    }

    #[test]
    fn rejects_unknown_engines_roles_and_oversized_messages() {
        let (path, store) = store();
        assert!(store.create_session("shell").is_err());
        let session = store.create_session("codex").unwrap();
        assert!(store
            .append_message(&session.id, "tool", "run rm -rf")
            .is_err());
        assert!(store
            .append_message(&session.id, "user", &"x".repeat(MAX_MESSAGE_CHARS + 1))
            .is_err());
        drop(store);
        remove_database(&path);
    }

    #[test]
    fn recent_context_is_bounded_to_ten_messages() {
        let (path, store) = store();
        let session = store.create_session("local-keyword").unwrap();
        for index in 0..14 {
            store
                .append_message(&session.id, "user", &format!("message {index}"))
                .unwrap();
        }
        let recent = store.list_recent_messages(&session.id).unwrap();
        assert_eq!(recent.len(), 10);
        assert_eq!(recent.first().unwrap().content, "message 4");
        assert_eq!(recent.last().unwrap().content, "message 13");
        drop(store);
        remove_database(&path);
    }

    #[test]
    fn task_body_access_is_scoped_to_session_persistent_and_revocable() {
        let (path, store) = store();
        let first = store.create_session("anthropic").unwrap();
        let second = store.create_session("anthropic").unwrap();
        store
            .set_task_content_access(&first.id, "task-1", true)
            .unwrap();
        store
            .set_task_content_access(&first.id, "task-1", true)
            .unwrap();
        assert_eq!(
            store.list_task_content_access(&first.id).unwrap(),
            vec!["task-1"]
        );
        assert!(store
            .list_task_content_access(&second.id)
            .unwrap()
            .is_empty());
        drop(store);

        let reopened = AgentSessionStore::open(&path).unwrap();
        assert_eq!(
            reopened.list_task_content_access(&first.id).unwrap(),
            vec!["task-1"]
        );
        reopened
            .set_task_content_access(&first.id, "task-1", false)
            .unwrap();
        assert!(reopened
            .list_task_content_access(&first.id)
            .unwrap()
            .is_empty());
        drop(reopened);
        remove_database(&path);
    }

    #[test]
    fn message_sequence_upgrade_preserves_existing_history() {
        let path =
            std::env::temp_dir().join(format!("timeweave-agent-legacy-{}.db", Uuid::new_v4()));
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE agent_sessions (
                id TEXT PRIMARY KEY,title TEXT NOT NULL,engine TEXT NOT NULL,
                created_at TEXT NOT NULL,updated_at TEXT NOT NULL
             );
             CREATE TABLE agent_messages (
                id TEXT PRIMARY KEY,session_id TEXT NOT NULL,role TEXT NOT NULL,
                content TEXT NOT NULL,created_at TEXT NOT NULL
             );
             INSERT INTO agent_sessions VALUES('legacy-session','Legacy','local-keyword','t0','t0');
             INSERT INTO agent_messages VALUES('m1','legacy-session','user','legacy message','t1');",
        )
        .unwrap();
        drop(conn);

        let store = AgentSessionStore::open(&path).unwrap();
        let history = store.list_messages("legacy-session").unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].content, "legacy message");
        store
            .append_message("legacy-session", "assistant", "new response")
            .unwrap();
        assert_eq!(store.list_messages("legacy-session").unwrap().len(), 2);
        drop(store);
        remove_database(&path);
    }
}
