//! Unified task domain. Intentionally isolated until every client uses this format.
//! An instance owns completion; fragments exist only to place/split it on a calendar.
use chrono::{NaiveDate, NaiveDateTime};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::AppError;

pub const FORMAT_ID: i64 = 0x545732;
pub const FORMAT_VERSION: i64 = 2;
pub const DATABASE_FILE: &str = "timeweave-tasks.db";
pub const SYNC_DIRECTORY: &str = "TimeWeave/tasks-v1";

const SCHEMA: &str = r#"
CREATE TABLE projects (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL CHECK(length(trim(name)) > 0),
 name_key TEXT NOT NULL UNIQUE,
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE task_definitions (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL CHECK(length(trim(title)) > 0),
 markdown_content TEXT NOT NULL DEFAULT '',
 priority INTEGER NOT NULL DEFAULT 0 CHECK(priority BETWEEN 0 AND 3),
 visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','shareable')),
 sort_order INTEGER NOT NULL DEFAULT 0,
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
 project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE task_tags (
 task_id TEXT NOT NULL REFERENCES task_definitions(id) ON DELETE CASCADE,
 tag TEXT NOT NULL CHECK(length(trim(tag)) > 0), PRIMARY KEY(task_id, tag)
);
CREATE TABLE repeat_rules (
 id TEXT PRIMARY KEY,
 task_id TEXT NOT NULL UNIQUE REFERENCES task_definitions(id) ON DELETE CASCADE,
 cadence TEXT NOT NULL CHECK(cadence IN ('daily','weekly','monthly','yearly')),
 interval INTEGER NOT NULL CHECK(interval > 0),
 weekdays INTEGER NOT NULL CHECK(weekdays BETWEEN 0 AND 127),
 start_date TEXT NOT NULL, end_date TEXT,
 start_time TEXT NOT NULL, duration_minutes INTEGER NOT NULL CHECK(duration_minutes > 0),
 max_occurrences INTEGER CHECK(max_occurrences > 0),
 kind TEXT NOT NULL DEFAULT 'focus' CHECK(kind IN ('focus','meeting','interruption','break','routine')),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
);
CREATE TABLE task_instances (
 id TEXT PRIMARY KEY,
 task_id TEXT NOT NULL REFERENCES task_definitions(id) ON DELETE CASCADE,
 rule_id TEXT REFERENCES repeat_rules(id),
 occurrence_date TEXT,
 planned_day TEXT,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','completed','cancelled')),
 completed_at TEXT,
 CHECK((rule_id IS NULL AND occurrence_date IS NULL) OR (rule_id IS NOT NULL AND occurrence_date IS NOT NULL)),
 CHECK((state = 'completed' AND completed_at IS NOT NULL) OR (state != 'completed' AND completed_at IS NULL))
);
CREATE UNIQUE INDEX one_ordinary_instance ON task_instances(task_id) WHERE rule_id IS NULL;
CREATE UNIQUE INDEX one_repeat_occurrence ON task_instances(rule_id, occurrence_date) WHERE rule_id IS NOT NULL;
CREATE TABLE time_fragments (
 id TEXT PRIMARY KEY,
 instance_id TEXT NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
 start_at TEXT NOT NULL, end_at TEXT NOT NULL CHECK(end_at > start_at),
 kind TEXT NOT NULL CHECK(kind IN ('focus','meeting','interruption','break','routine')),
 completed_at TEXT
);
CREATE INDEX fragment_range ON time_fragments(start_at,end_at);
CREATE INDEX fragment_instance ON time_fragments(instance_id);
CREATE INDEX instance_task ON task_instances(task_id);
CREATE TABLE split_snapshots (
 id TEXT PRIMARY KEY,
 instance_id TEXT NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
 original_json TEXT NOT NULL,
 expected_json TEXT NOT NULL
);
CREATE TABLE task_operations (
 id TEXT PRIMARY KEY,
 created_at TEXT NOT NULL,
 before_json TEXT NOT NULL,
 after_json TEXT NOT NULL,
 undone INTEGER NOT NULL DEFAULT 0 CHECK(undone IN (0,1)),
 source TEXT NOT NULL DEFAULT 'core', summary TEXT NOT NULL DEFAULT '', changes_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE task_proposals (id TEXT PRIMARY KEY,changes_json TEXT NOT NULL,before_json TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','applied','cancelled','undone')));
CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT '');
"#;

pub fn validate_format(conn: &Connection) -> Result<(), AppError> {
    let id: i64 = conn.query_row("PRAGMA application_id", [], |r| r.get(0))?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if id != FORMAT_ID || !(1..=FORMAT_VERSION).contains(&version) {
        return Err(AppError::validation(
            "此文件不是当前统一任务格式，旧版数据库请使用旧版应用打开。",
        ));
    }
    let integrity: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    if integrity != "ok" {
        return Err(AppError::validation("数据库完整性检查失败。"));
    }
    let mut foreign_keys = conn.prepare("PRAGMA foreign_key_check")?;
    if foreign_keys.query([])?.next()?.is_some() {
        return Err(AppError::validation("数据库关联检查失败。"));
    }
    // A matching header alone is not proof that the file contains this schema.
    conn.prepare("SELECT t.title,i.state,f.start_at FROM task_definitions t LEFT JOIN task_instances i ON i.task_id=t.id LEFT JOIN time_fragments f ON f.instance_id=i.id LIMIT 0")?;
    conn.prepare("SELECT r.kind,s.original_json,o.before_json,p.changes_json,v.value,t.tag FROM repeat_rules r LEFT JOIN split_snapshots s ON 0 LEFT JOIN task_operations o ON 0 LEFT JOIN task_proposals p ON 0 LEFT JOIN preferences v ON 0 LEFT JOIN task_tags t ON 0 LIMIT 0")?;
    if version >= 2 {
        conn.prepare("SELECT p.id,p.name_key,t.project_id FROM projects p LEFT JOIN task_definitions t ON 0 LIMIT 0")?;
    }
    Ok(())
}

/// Upgrades an existing v1 database in one transaction. The initial schema is
/// already v2, so this only runs for a store created by a previous app build.
pub fn migrate_v1_to_v2(conn: &Connection) -> Result<(), AppError> {
    let id: i64 = conn.query_row("PRAGMA application_id", [], |r| r.get(0))?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if id != FORMAT_ID || version == FORMAT_VERSION {
        return Ok(());
    }
    if version != 1 {
        return Err(AppError::validation(
            "此文件不是当前统一任务格式，旧版数据库请使用旧版应用打开。",
        ));
    }
    let tx = crate::unit_of_work::begin(conn)?;
    tx.execute_batch(
        "CREATE TABLE projects (
           id TEXT PRIMARY KEY,
           name TEXT NOT NULL CHECK(length(trim(name)) > 0),
           name_key TEXT NOT NULL UNIQUE,
           archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
           created_at TEXT NOT NULL, updated_at TEXT NOT NULL
         );
         ALTER TABLE task_definitions
           ADD COLUMN project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL;",
    )?;
    tx.pragma_update(None, "user_version", FORMAT_VERSION)?;
    tx.commit()?;
    Ok(())
}

pub fn initialize(conn: &Connection) -> Result<(), AppError> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    let objects: i64 = conn.query_row(
        "SELECT count(*) FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
        [],
        |r| r.get(0),
    )?;
    let id: i64 = conn.query_row("PRAGMA application_id", [], |r| r.get(0))?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if objects != 0 || id != 0 || version != 0 {
        migrate_v1_to_v2(conn)?;
        return validate_format(conn);
    }
    let tx = crate::unit_of_work::begin(conn)?;
    tx.execute_batch(SCHEMA)?;
    tx.pragma_update(None, "application_id", FORMAT_ID)?;
    tx.pragma_update(None, "user_version", FORMAT_VERSION)?;
    tx.commit()?;
    validate_format(conn)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fragment {
    pub id: String,
    pub instance_id: String,
    pub start_at: String,
    pub end_at: String,
    pub kind: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub id: String,
    pub task_id: String,
    pub rule_id: Option<String>,
    pub occurrence_date: Option<String>,
    pub planned_day: Option<String>,
    pub state: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    pub markdown_content: String,
    pub priority: i64,
    pub visibility: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct InstanceSnapshot {
    instance: Instance,
    fragments: Vec<Fragment>,
}

fn clock(value: &str) -> Result<NaiveDateTime, AppError> {
    NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M"))
        .map_err(|_| AppError::InvalidTime(value.into()))
}

fn date(value: &str) -> Result<(), AppError> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| AppError::InvalidTime(value.into()))?;
    Ok(())
}

pub fn create_task(
    conn: &Connection,
    title: &str,
    priority: i64,
    tags: &[String],
    at: &str,
) -> Result<(Task, Instance), AppError> {
    clock(at)?;
    if title.trim().is_empty() || !(0..=3).contains(&priority) {
        return Err(AppError::validation(
            "任务名称不能为空，优先级必须在 0 到 3 之间。",
        ));
    }
    let task_id = Uuid::new_v4().to_string();
    let instance_id = Uuid::new_v4().to_string();
    let mut tags: Vec<String> = tags
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    tags.sort();
    tags.dedup();
    let tx = crate::unit_of_work::begin(conn)?;
    tx.execute("INSERT INTO task_definitions(id,title,priority,created_at,updated_at) VALUES (?1,?2,?3,?4,?4)", params![task_id,title.trim(),priority,at])?;
    tx.execute(
        "INSERT INTO task_instances(id,task_id) VALUES (?1,?2)",
        params![instance_id, task_id],
    )?;
    for tag in &tags {
        tx.execute(
            "INSERT INTO task_tags(task_id,tag) VALUES (?1,?2)",
            params![task_id, tag],
        )?;
    }
    tx.commit()?;
    let task = Task {
        id: task_id,
        title: title.trim().into(),
        markdown_content: String::new(),
        priority,
        visibility: "private".into(),
        tags,
    };
    Ok((task, get_instance(conn, &instance_id)?))
}

pub fn get_instance(conn: &Connection, id: &str) -> Result<Instance, AppError> {
    conn.query_row("SELECT id,task_id,rule_id,occurrence_date,planned_day,state,completed_at FROM task_instances WHERE id=?1",[id],|r| Ok(Instance {
        id:r.get(0)?,task_id:r.get(1)?,rule_id:r.get(2)?,occurrence_date:r.get(3)?,planned_day:r.get(4)?,state:r.get(5)?,completed_at:r.get(6)?,
    })).optional()?.ok_or_else(|| AppError::not_found("执行实例"))
}

pub fn fragments(conn: &Connection, instance: &str) -> Result<Vec<Fragment>, AppError> {
    let mut statement = conn.prepare("SELECT id,instance_id,start_at,end_at,kind,completed_at FROM time_fragments WHERE instance_id=?1 ORDER BY start_at,id")?;
    let rows = statement.query_map([instance], |r| {
        Ok(Fragment {
            id: r.get(0)?,
            instance_id: r.get(1)?,
            start_at: r.get(2)?,
            end_at: r.get(3)?,
            kind: r.get(4)?,
            completed_at: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn snapshot(conn: &Connection, id: &str) -> Result<InstanceSnapshot, AppError> {
    Ok(InstanceSnapshot {
        instance: get_instance(conn, id)?,
        fragments: fragments(conn, id)?,
    })
}

fn log_operation(
    conn: &Connection,
    before: &InstanceSnapshot,
    after: &InstanceSnapshot,
    at: &str,
) -> Result<String, AppError> {
    let id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO task_operations(id,created_at,before_json,after_json) VALUES (?1,?2,?3,?4)",
        params![
            id,
            at,
            serde_json::to_string(before)?,
            serde_json::to_string(after)?
        ],
    )?;
    Ok(id)
}

fn require_pending(instance: &Instance) -> Result<(), AppError> {
    if instance.state != "pending" {
        return Err(AppError::validation("请先恢复此任务，再调整时间。"));
    }
    Ok(())
}

fn recompute_completion(conn: &Connection, instance: &str, at: &str) -> Result<(), AppError> {
    let parts = fragments(conn, instance)?;
    let completed = !parts.is_empty() && parts.iter().all(|f| f.completed_at.is_some());
    conn.execute(
        "UPDATE task_instances SET state=?2,completed_at=?3 WHERE id=?1",
        params![
            instance,
            if completed { "completed" } else { "pending" },
            if completed { Some(at) } else { None }
        ],
    )?;
    Ok(())
}

pub fn set_planned_day(
    conn: &Connection,
    id: &str,
    day: Option<&str>,
    at: &str,
) -> Result<String, AppError> {
    clock(at)?;
    if let Some(day) = day {
        date(day)?;
    }
    let tx = crate::unit_of_work::begin(conn)?;
    let before = snapshot(&tx, id)?;
    require_pending(&before.instance)?;
    if !before.fragments.is_empty() && day.is_some() {
        return Err(AppError::validation("已有具体时间，无需加入待安排。"));
    }
    tx.execute(
        "UPDATE task_instances SET planned_day=?2 WHERE id=?1",
        params![id, day],
    )?;
    let operation = log_operation(&tx, &before, &snapshot(&tx, id)?, at)?;
    tx.commit()?;
    Ok(operation)
}

pub fn schedule(
    conn: &Connection,
    id: &str,
    start: &str,
    end: &str,
    kind: &str,
    at: &str,
) -> Result<(Fragment, String), AppError> {
    let start = clock(start)?;
    let end = clock(end)?;
    clock(at)?;
    if end <= start {
        return Err(AppError::validation("结束时间必须晚于开始时间。"));
    }
    if !["focus", "meeting", "interruption", "break", "routine"].contains(&kind) {
        return Err(AppError::validation("未知日程类型。"));
    }
    let tx = crate::unit_of_work::begin(conn)?;
    let before = snapshot(&tx, id)?;
    require_pending(&before.instance)?;
    if !before.fragments.is_empty() {
        return Err(AppError::validation(
            "已有具体时间，请改期；新增片段仅通过插入切分生成。",
        ));
    }
    let f = Fragment {
        id: Uuid::new_v4().to_string(),
        instance_id: id.into(),
        start_at: start.format("%Y-%m-%dT%H:%M:%S").to_string(),
        end_at: end.format("%Y-%m-%dT%H:%M:%S").to_string(),
        kind: kind.into(),
        completed_at: None,
    };
    tx.execute(
        "INSERT INTO time_fragments(id,instance_id,start_at,end_at,kind) VALUES (?1,?2,?3,?4,?5)",
        params![f.id, id, f.start_at, f.end_at, kind],
    )?;
    tx.execute(
        "UPDATE task_instances SET planned_day=NULL WHERE id=?1",
        [id],
    )?;
    let op = log_operation(&tx, &before, &snapshot(&tx, id)?, at)?;
    tx.commit()?;
    Ok((f, op))
}

pub fn complete_instance(
    conn: &Connection,
    id: &str,
    completed: bool,
    at: &str,
) -> Result<String, AppError> {
    clock(at)?;
    let tx = crate::unit_of_work::begin(conn)?;
    let before = snapshot(&tx, id)?;
    if before.instance.state == "cancelled" {
        return Err(AppError::validation("已取消的执行实例不能完成。"));
    }
    if before.instance.rule_id.is_some()
        && !before.fragments.is_empty()
        && completed
        && before.fragments.len() > 1
    {
        return Err(AppError::validation("请逐段完成此重复任务的时间片段。"));
    }
    tx.execute(
        "UPDATE time_fragments SET completed_at=?2 WHERE instance_id=?1",
        params![id, if completed { Some(at) } else { None }],
    )?;
    tx.execute("UPDATE task_instances SET state=?2,completed_at=?3,planned_day=CASE WHEN ?2='completed' THEN NULL ELSE planned_day END WHERE id=?1",params![id,if completed {"completed"} else {"pending"},if completed {Some(at)} else {None}])?;
    let op = log_operation(&tx, &before, &snapshot(&tx, id)?, at)?;
    tx.commit()?;
    Ok(op)
}

pub fn complete_fragment(
    conn: &Connection,
    fragment: &str,
    completed: bool,
    at: &str,
) -> Result<String, AppError> {
    clock(at)?;
    let tx = crate::unit_of_work::begin(conn)?;
    let id: String = tx.query_row(
        "SELECT instance_id FROM time_fragments WHERE id=?1",
        [fragment],
        |r| r.get(0),
    )?;
    let before = snapshot(&tx, &id)?;
    if before.instance.state == "cancelled" {
        return Err(AppError::validation("已取消的执行实例不能完成。"));
    }
    tx.execute(
        "UPDATE time_fragments SET completed_at=?2 WHERE id=?1",
        params![fragment, if completed { Some(at) } else { None }],
    )?;
    recompute_completion(&tx, &id, at)?;
    let op = log_operation(&tx, &before, &snapshot(&tx, &id)?, at)?;
    tx.commit()?;
    Ok(op)
}

pub fn remove_fragment(conn: &Connection, fragment: &str, at: &str) -> Result<String, AppError> {
    clock(at)?;
    let tx = crate::unit_of_work::begin(conn)?;
    let id: String = tx.query_row(
        "SELECT instance_id FROM time_fragments WHERE id=?1",
        [fragment],
        |r| r.get(0),
    )?;
    let before = snapshot(&tx, &id)?;
    tx.execute("DELETE FROM time_fragments WHERE id=?1", [fragment])?;
    if before.instance.state != "cancelled" {
        recompute_completion(&tx, &id, at)?;
    }
    let op = log_operation(&tx, &before, &snapshot(&tx, &id)?, at)?;
    tx.commit()?;
    Ok(op)
}

pub fn inbox_instances(conn: &Connection) -> Result<Vec<String>, AppError> {
    let mut q=conn.prepare("SELECT i.id FROM task_instances i JOIN task_definitions t ON t.id=i.task_id WHERE i.state='pending' AND t.archived=0 AND NOT EXISTS(SELECT 1 FROM time_fragments f WHERE f.instance_id=i.id) ORDER BY t.sort_order,i.id")?;
    let rows = q
        .query_map([], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn today_instance(
    conn: &Connection,
    task: &str,
    today: &str,
) -> Result<Option<String>, AppError> {
    date(today)?;
    Ok(conn.query_row("SELECT id FROM task_instances WHERE task_id=?1 AND state='pending' AND (rule_id IS NULL OR occurrence_date=?2) ORDER BY id LIMIT 1",params![task,today],|r|r.get(0)).optional()?)
}

#[derive(Serialize, Deserialize)]
struct SplitExpectation {
    source: InstanceSnapshot,
    insertion_id: String,
}

/// Insertion cuts only one instance. The inserted task already has its own
/// scheduled fragment; no second task or completion state is created here.
pub fn split_around(
    conn: &Connection,
    target: &str,
    insertion: &str,
    at: &str,
) -> Result<(String, String), AppError> {
    clock(at)?;
    let tx = crate::unit_of_work::begin(conn)?;
    let source: String = tx.query_row(
        "SELECT instance_id FROM time_fragments WHERE id=?1",
        [target],
        |r| r.get(0),
    )?;
    let before = snapshot(&tx, &source)?;
    require_pending(&before.instance)?;
    let original = before
        .fragments
        .iter()
        .find(|f| f.id == target)
        .ok_or_else(|| AppError::not_found("被切分的时间片段"))?;
    if original.completed_at.is_some() {
        return Err(AppError::validation("已完成片段不能切分。"));
    }
    let inserted: Fragment = tx.query_row(
        "SELECT id,instance_id,start_at,end_at,kind,completed_at FROM time_fragments WHERE id=?1",
        [insertion],
        |r| {
            Ok(Fragment {
                id: r.get(0)?,
                instance_id: r.get(1)?,
                start_at: r.get(2)?,
                end_at: r.get(3)?,
                kind: r.get(4)?,
                completed_at: r.get(5)?,
            })
        },
    )?;
    if inserted.instance_id == source || inserted.completed_at.is_some() {
        return Err(AppError::validation("不能插入同一任务实例或已完成的片段。"));
    }
    require_pending(&get_instance(&tx, &inserted.instance_id)?)?;
    let start = clock(&inserted.start_at)?;
    let end = clock(&inserted.end_at)?;
    if start < clock(&original.start_at)? + chrono::Duration::minutes(5)
        || end > clock(&original.end_at)? - chrono::Duration::minutes(5)
    {
        return Err(AppError::validation(
            "插入后原时间段两侧至少各保留 5 分钟。",
        ));
    }
    tx.execute(
        "UPDATE time_fragments SET end_at=?2 WHERE id=?1",
        params![target, inserted.start_at],
    )?;
    tx.execute(
        "INSERT INTO time_fragments(id,instance_id,start_at,end_at,kind) VALUES (?1,?2,?3,?4,?5)",
        params![
            Uuid::new_v4().to_string(),
            source,
            inserted.end_at,
            original.end_at,
            original.kind
        ],
    )?;
    let after = snapshot(&tx, &source)?;
    let group = Uuid::new_v4().to_string();
    tx.execute("INSERT INTO split_snapshots(id,instance_id,original_json,expected_json) VALUES (?1,?2,?3,?4)",params![group,source,serde_json::to_string(&before)?,serde_json::to_string(&SplitExpectation{source:after.clone(),insertion_id:insertion.into()})?])?;
    let operation = log_operation(&tx, &before, &after, at)?;
    tx.commit()?;
    Ok((group, operation))
}

pub fn merge_split(conn: &Connection, group: &str, at: &str) -> Result<String, AppError> {
    clock(at)?;
    let tx = crate::unit_of_work::begin(conn)?;
    let (original, expected): (String, String) = tx.query_row(
        "SELECT original_json,expected_json FROM split_snapshots WHERE id=?1",
        [group],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let original: InstanceSnapshot = serde_json::from_str(&original)?;
    let expected: SplitExpectation = serde_json::from_str(&expected)?;
    let before = snapshot(&tx, &original.instance.id)?;
    if before != expected.source {
        return Err(AppError::validation("原片段已修改或执行，无法安全合并。"));
    }
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM time_fragments WHERE id=?1)",
        [&expected.insertion_id],
        |r| r.get(0),
    )?;
    if exists {
        return Err(AppError::validation(
            "请先移除插入的时间安排，再合并原任务。",
        ));
    }
    tx.execute(
        "DELETE FROM time_fragments WHERE instance_id=?1",
        [&original.instance.id],
    )?;
    for f in &original.fragments {
        tx.execute("INSERT INTO time_fragments(id,instance_id,start_at,end_at,kind,completed_at) VALUES (?1,?2,?3,?4,?5,?6)",params![f.id,f.instance_id,f.start_at,f.end_at,f.kind,f.completed_at])?;
    }
    let op = log_operation(&tx, &before, &snapshot(&tx, &original.instance.id)?, at)?;
    // Keep the snapshot: undoing this merge restores its exact expected state.
    tx.commit()?;
    Ok(op)
}

pub fn undo(conn: &Connection, operation: &str) -> Result<(), AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    let (before, after, undone): (String, String, bool) = tx.query_row(
        "SELECT before_json,after_json,undone FROM task_operations WHERE id=?1",
        [operation],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if undone {
        return Err(AppError::validation("此操作已撤销。"));
    }
    let before: InstanceSnapshot = serde_json::from_str(&before)?;
    let after: InstanceSnapshot = serde_json::from_str(&after)?;
    if snapshot(&tx, &after.instance.id)? != after {
        return Err(AppError::validation("任务已发生后续修改，不能覆盖撤销。"));
    }
    tx.execute(
        "DELETE FROM time_fragments WHERE instance_id=?1",
        [&before.instance.id],
    )?;
    tx.execute(
        "UPDATE task_instances SET planned_day=?2,state=?3,completed_at=?4 WHERE id=?1",
        params![
            before.instance.id,
            before.instance.planned_day,
            before.instance.state,
            before.instance.completed_at
        ],
    )?;
    for f in before.fragments {
        tx.execute("INSERT INTO time_fragments(id,instance_id,start_at,end_at,kind,completed_at) VALUES (?1,?2,?3,?4,?5,?6)",params![f.id,f.instance_id,f.start_at,f.end_at,f.kind,f.completed_at])?;
    }
    tx.execute(
        "UPDATE task_operations SET undone=1 WHERE id=?1",
        [operation],
    )?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    const AT: &str = "2026-11-19T09:00:00";
    fn db() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        initialize(&mut c).unwrap();
        c
    }
    #[test]
    fn rejects_legacy_and_initializes_idempotently() {
        let mut c = db();
        initialize(&mut c).unwrap();
        let mut old = Connection::open_in_memory().unwrap();
        old.execute_batch("CREATE TABLE tasks(id TEXT); PRAGMA user_version=11;")
            .unwrap();
        assert!(initialize(&mut old).is_err());
        assert!(old.prepare("SELECT * FROM tasks").is_ok());
    }
    #[test]
    fn ordinary_lifecycle_and_undo_preserve_task() {
        let mut c = db();
        let (t, i) =
            create_task(&mut c, "  方案  ", 2, &[" 工作 ".into(), "工作".into()], AT).unwrap();
        assert_eq!(t.tags, vec!["工作"]);
        assert_eq!(inbox_instances(&c).unwrap(), vec![i.id.clone()]);
        set_planned_day(&mut c, &i.id, Some("2026-11-19"), AT).unwrap();
        let (f, _) = schedule(
            &mut c,
            &i.id,
            "2026-11-19T10:00",
            "2026-11-19T11:00",
            "focus",
            AT,
        )
        .unwrap();
        assert!(inbox_instances(&c).unwrap().is_empty());
        assert!(get_instance(&c, &i.id).unwrap().planned_day.is_none());
        let op = complete_fragment(&mut c, &f.id, true, AT).unwrap();
        assert_eq!(get_instance(&c, &i.id).unwrap().state, "completed");
        undo(&mut c, &op).unwrap();
        assert_eq!(get_instance(&c, &i.id).unwrap().state, "pending");
        remove_fragment(&mut c, &f.id, AT).unwrap();
        assert_eq!(inbox_instances(&c).unwrap(), vec![i.id]);
    }
    #[test]
    fn fragments_complete_one_instance_and_undo_checks_conflicts() {
        let mut c = db();
        let (_, i) = create_task(&mut c, "方案", 0, &[], AT).unwrap();
        let (f, _) = schedule(
            &mut c,
            &i.id,
            "2026-11-19T10:00",
            "2026-11-19T11:00",
            "focus",
            AT,
        )
        .unwrap();
        c.execute("INSERT INTO time_fragments(id,instance_id,start_at,end_at,kind) VALUES ('second',?1,'2026-11-19T12:00:00','2026-11-19T13:00:00','focus')",[&i.id]).unwrap();
        let op = complete_fragment(&mut c, &f.id, true, AT).unwrap();
        assert_eq!(get_instance(&c, &i.id).unwrap().state, "pending");
        complete_fragment(&mut c, "second", true, AT).unwrap();
        assert_eq!(get_instance(&c, &i.id).unwrap().state, "completed");
        assert!(undo(&mut c, &op).is_err());
        complete_fragment(&mut c, "second", false, AT).unwrap();
        assert_eq!(get_instance(&c, &i.id).unwrap().state, "pending");
    }
    #[test]
    fn invalid_writes_do_not_change_state() {
        let mut c = db();
        assert!(create_task(&mut c, " ", 0, &[], AT).is_err());
        let (_, i) = create_task(&mut c, "方案", 0, &[], AT).unwrap();
        assert!(schedule(
            &mut c,
            &i.id,
            "2026-11-19T11:00",
            "2026-11-19T10:00",
            "focus",
            AT
        )
        .is_err());
        assert!(fragments(&c, &i.id).unwrap().is_empty());
        complete_instance(&mut c, &i.id, true, AT).unwrap();
        assert!(set_planned_day(&mut c, &i.id, Some("2026-11-19"), AT).is_err());
    }
    #[test]
    fn insertion_and_merge_keep_one_instance_and_protect_execution() {
        let mut c = db();
        let (_, source) = create_task(&mut c, "方案", 0, &[], AT).unwrap();
        let (f, _) = schedule(
            &mut c,
            &source.id,
            "2026-11-19T09:00",
            "2026-11-19T12:00",
            "focus",
            AT,
        )
        .unwrap();
        let (_, meeting) = create_task(&mut c, "会议", 0, &[], AT).unwrap();
        let (inserted, _) = schedule(
            &mut c,
            &meeting.id,
            "2026-11-19T10:00",
            "2026-11-19T11:00",
            "meeting",
            AT,
        )
        .unwrap();
        let (group, _) = split_around(&mut c, &f.id, &inserted.id, AT).unwrap();
        assert_eq!(fragments(&c, &source.id).unwrap().len(), 2);
        assert!(merge_split(&mut c, &group, AT).is_err());
        remove_fragment(&mut c, &inserted.id, AT).unwrap();
        let op = merge_split(&mut c, &group, AT).unwrap();
        assert_eq!(fragments(&c, &source.id).unwrap(), vec![f.clone()]);
        undo(&mut c, &op).unwrap();
        assert_eq!(fragments(&c, &source.id).unwrap().len(), 2);
        complete_fragment(&mut c, &f.id, true, AT).unwrap();
        assert!(merge_split(&mut c, &group, AT).is_err());
    }

    pub(crate) const V1_SCHEMA: &str = r#"
CREATE TABLE task_definitions (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL CHECK(length(trim(title)) > 0),
 markdown_content TEXT NOT NULL DEFAULT '',
 priority INTEGER NOT NULL DEFAULT 0 CHECK(priority BETWEEN 0 AND 3),
 visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','shareable')),
 sort_order INTEGER NOT NULL DEFAULT 0,
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE task_tags (
 task_id TEXT NOT NULL REFERENCES task_definitions(id) ON DELETE CASCADE,
 tag TEXT NOT NULL CHECK(length(trim(tag)) > 0), PRIMARY KEY(task_id, tag)
);
CREATE TABLE repeat_rules (
 id TEXT PRIMARY KEY,
 task_id TEXT NOT NULL UNIQUE REFERENCES task_definitions(id) ON DELETE CASCADE,
 cadence TEXT NOT NULL CHECK(cadence IN ('daily','weekly','monthly','yearly')),
 interval INTEGER NOT NULL CHECK(interval > 0),
 weekdays INTEGER NOT NULL CHECK(weekdays BETWEEN 0 AND 127),
 start_date TEXT NOT NULL, end_date TEXT,
 start_time TEXT NOT NULL, duration_minutes INTEGER NOT NULL CHECK(duration_minutes > 0),
 max_occurrences INTEGER CHECK(max_occurrences > 0),
 kind TEXT NOT NULL DEFAULT 'focus' CHECK(kind IN ('focus','meeting','interruption','break','routine')),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
);
CREATE TABLE task_instances (
 id TEXT PRIMARY KEY,
 task_id TEXT NOT NULL REFERENCES task_definitions(id) ON DELETE CASCADE,
 rule_id TEXT REFERENCES repeat_rules(id),
 occurrence_date TEXT,
 planned_day TEXT,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','completed','cancelled')),
 completed_at TEXT,
 CHECK((rule_id IS NULL AND occurrence_date IS NULL) OR (rule_id IS NOT NULL AND occurrence_date IS NOT NULL)),
 CHECK((state = 'completed' AND completed_at IS NOT NULL) OR (state != 'completed' AND completed_at IS NULL))
);
CREATE UNIQUE INDEX one_ordinary_instance ON task_instances(task_id) WHERE rule_id IS NULL;
CREATE UNIQUE INDEX one_repeat_occurrence ON task_instances(rule_id, occurrence_date) WHERE rule_id IS NOT NULL;
CREATE TABLE time_fragments (
 id TEXT PRIMARY KEY,
 instance_id TEXT NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
 start_at TEXT NOT NULL, end_at TEXT NOT NULL CHECK(end_at > start_at),
 kind TEXT NOT NULL CHECK(kind IN ('focus','meeting','interruption','break','routine')),
 completed_at TEXT
);
CREATE INDEX fragment_range ON time_fragments(start_at,end_at);
CREATE INDEX fragment_instance ON time_fragments(instance_id);
CREATE INDEX instance_task ON task_instances(task_id);
CREATE TABLE split_snapshots (
 id TEXT PRIMARY KEY,
 instance_id TEXT NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
 original_json TEXT NOT NULL,
 expected_json TEXT NOT NULL
);
CREATE TABLE task_operations (
 id TEXT PRIMARY KEY,
 created_at TEXT NOT NULL,
 before_json TEXT NOT NULL,
 after_json TEXT NOT NULL,
 undone INTEGER NOT NULL DEFAULT 0 CHECK(undone IN (0,1)),
 source TEXT NOT NULL DEFAULT 'core', summary TEXT NOT NULL DEFAULT '', changes_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE task_proposals (id TEXT PRIMARY KEY,changes_json TEXT NOT NULL,before_json TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','applied','cancelled','undone')));
CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT '');
"#;

    fn v1_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        conn.execute_batch(V1_SCHEMA).unwrap();
        conn.pragma_update(None, "application_id", FORMAT_ID)
            .unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute_batch(
            "INSERT INTO task_definitions(id,title,created_at,updated_at) VALUES ('t1','v1 任务','2026-11-01T09:00:00','2026-11-01T09:00:00');
             INSERT INTO task_tags(task_id,tag) VALUES ('t1','旧标签');
             INSERT INTO task_instances(id,task_id,state) VALUES ('i1','t1','pending');
             INSERT INTO time_fragments(id,instance_id,start_at,end_at,kind) VALUES ('f1','i1','2026-11-19T09:00:00','2026-11-19T10:00:00','focus');
             INSERT INTO repeat_rules(id,task_id,cadence,interval,weekdays,start_date,start_time,duration_minutes) VALUES ('r1','t1','weekly',1,1,'2026-11-01','09:00',60);",
        )
        .unwrap();
        conn
    }

    #[test]
    fn v1_upgrade_preserves_rows_and_is_retryable() {
        let conn = v1_db();
        migrate_v1_to_v2(&conn).unwrap();
        validate_format(&conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, FORMAT_VERSION);
        let counts: (i64, i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT (SELECT count(*) FROM task_definitions),(SELECT count(*) FROM task_tags),(SELECT count(*) FROM task_instances),(SELECT count(*) FROM time_fragments),(SELECT count(*) FROM repeat_rules),(SELECT count(*) FROM projects)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        assert_eq!(counts, (1, 1, 1, 1, 1, 0));
        assert_eq!(
            conn.query_row(
                "SELECT title FROM task_definitions WHERE id='t1'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "v1 任务"
        );
        let project: Option<String> = conn
            .query_row(
                "SELECT project_id FROM task_definitions WHERE id='t1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(project.is_none());
        migrate_v1_to_v2(&conn).unwrap();
    }

    #[test]
    fn failed_v1_upgrade_rolls_back_without_a_half_migration() {
        let conn = v1_db();
        conn.execute("CREATE TABLE projects(id TEXT)", []).unwrap();
        assert!(migrate_v1_to_v2(&conn).is_err());
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 1);
        let columns: i64 = conn
            .query_row(
                "SELECT count(*) FROM pragma_table_info('task_definitions') WHERE name='project_id'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(columns, 0);
    }

    #[test]
    fn v2_header_is_required_but_unknown_versions_are_rejected() {
        let c = db();
        c.pragma_update(None, "user_version", 3).unwrap();
        assert!(validate_format(&c).is_err());
    }
}
