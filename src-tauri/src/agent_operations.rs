//! Confirmation and undo are transactions over one authoritative task domain.
use crate::{error::AppError, repository, timeutil};
use rusqlite::{params, params_from_iter, types::Value as SqlValue, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ScheduleChange {
    Create {
        #[serde(alias = "task_id")]
        task_id: String,
        #[serde(alias = "task_title")]
        task_title: Option<String>,
        #[serde(alias = "block_id")]
        block_id: String,
        #[serde(alias = "start_at")]
        start_at: String,
        #[serde(alias = "end_at")]
        end_at: String,
        kind: String,
    },
    Move {
        #[serde(alias = "block_id")]
        block_id: String,
        #[serde(alias = "new_start")]
        new_start: String,
        #[serde(alias = "new_end")]
        new_end: String,
    },
    Resize {
        #[serde(alias = "block_id")]
        block_id: String,
        #[serde(alias = "new_end")]
        new_end: String,
    },
    Delete {
        #[serde(alias = "block_id")]
        block_id: String,
    },
}

/// UI-only schedule actions. This type is intentionally separate from
/// `ScheduleChange`, which is the restricted set exposed to Agent proposals.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum UserScheduleAction {
    DeleteOccurrence {
        instance_id: String,
        scope: String,
    },
    Create {
        task_id: String,
        start_at: String,
        end_at: String,
        kind: String,
    },
    CreatePlanned {
        task_id: String,
        start_at: String,
        end_at: String,
        kind: String,
        #[serde(default)]
        require_free: bool,
        #[serde(default)]
        accept_any_planned: bool,
    },
    Move {
        block_id: String,
        new_start: String,
        new_end: String,
    },
    Resize {
        block_id: String,
        new_end: String,
    },
    Insert {
        target_block_id: String,
        inserted_block_id: String,
        inserted_start_at: String,
        inserted_end_at: String,
    },
    Complete {
        block_id: String,
        status: String,
    },
    Delete {
        block_id: String,
    },
    /// Deletes a task with all of its instances, fragments and repeat rules.
    /// Recorded like every other user action, so the deletion stays
    /// undoable through the shared snapshot/restore machinery.
    DeleteTask {
        task_id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleProposal {
    pub id: String,
    pub changes: Vec<ScheduleChange>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationResult {
    pub id: String,
    pub status: String,
    pub changed_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReversibleOperation {
    pub id: String,
    pub changes: Vec<ScheduleChange>,
    pub applied_at: String,
}

/// One entry of the read-only schedule operation history.
///
/// The history shows both Agent proposals and the user's own schedule
/// actions. It never grants an extra undo: `reversible` still only holds the
/// operations that may actually be undone right now.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationHistoryEntry {
    pub id: String,
    /// `agent` or `user_action`.
    pub source: String,
    /// A short human-readable summary of what the operation did.
    pub summary: String,
    pub applied_at: String,
    /// Whether this operation may still be undone right now.
    pub reversible: bool,
}

const TABLES: &[&str] = &[
    "projects",
    "task_definitions",
    "repeat_rules",
    "task_instances",
    "time_fragments",
    "task_tags",
    "split_snapshots",
];
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", content = "value")]
enum Cell {
    Null,
    Integer(i64),
    Real(f64),
    Text(String),
    Blob(Vec<u8>),
}
impl From<SqlValue> for Cell {
    fn from(v: SqlValue) -> Self {
        match v {
            SqlValue::Null => Self::Null,
            SqlValue::Integer(n) => Self::Integer(n),
            SqlValue::Real(n) => Self::Real(n),
            SqlValue::Text(s) => Self::Text(s),
            SqlValue::Blob(b) => Self::Blob(b),
        }
    }
}
impl From<Cell> for SqlValue {
    fn from(v: Cell) -> Self {
        match v {
            Cell::Null => Self::Null,
            Cell::Integer(n) => Self::Integer(n),
            Cell::Real(n) => Self::Real(n),
            Cell::Text(s) => Self::Text(s),
            Cell::Blob(b) => Self::Blob(b),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct TableState {
    table: String,
    columns: Vec<String>,
    rows: Vec<Vec<Cell>>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct DomainState(Vec<TableState>);
fn capture(conn: &Connection) -> Result<DomainState, AppError> {
    let mut tables = Vec::new();
    for table in TABLES {
        let mut q = conn.prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))?;
        let columns = q
            .column_names()
            .iter()
            .map(|s| s.to_string())
            .collect::<Vec<_>>();
        let count = columns.len();
        let rows = q
            .query_map([], |r| {
                (0..count)
                    .map(|n| r.get::<_, SqlValue>(n).map(Cell::from))
                    .collect::<Result<Vec<_>, _>>()
            })?
            .collect::<Result<Vec<_>, _>>()?;
        tables.push(TableState {
            table: table.to_string(),
            columns,
            rows,
        });
    }
    Ok(DomainState(tables))
}
fn restore(conn: &Connection, state: DomainState) -> Result<(), AppError> {
    let captured: std::collections::HashSet<&str> =
        state.0.iter().map(|table| table.table.as_str()).collect();
    for table in TABLES.iter().rev() {
        // A snapshot written before a table existed must leave that table
        // alone instead of deleting rows it never captured.
        if captured.contains(table) {
            conn.execute(&format!("DELETE FROM {table}"), [])?;
        }
    }
    for t in state.0 {
        if !TABLES.contains(&t.table.as_str())
            || t.columns
                .iter()
                .any(|c| !c.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
        {
            return Err(AppError::validation("撤销快照格式无效。"));
        }
        let sql = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            t.table,
            t.columns.join(","),
            vec!["?"; t.columns.len()].join(",")
        );
        for row in t.rows {
            conn.execute(&sql, params_from_iter(row.into_iter().map(SqlValue::from)))?;
        }
    }
    Ok(())
}
fn insert_log(
    conn: &Connection,
    id: &str,
    source: &str,
    changes: &str,
    before: &DomainState,
    after: &DomainState,
) -> Result<(), AppError> {
    let summary = if source == "agent" {
        "对话修改任务"
    } else {
        "修改任务"
    };
    insert_log_with_summary(conn, id, source, changes, before, after, summary)
}
fn insert_log_with_summary(
    conn: &Connection,
    id: &str,
    source: &str,
    changes: &str,
    before: &DomainState,
    after: &DomainState,
    summary: &str,
) -> Result<(), AppError> {
    conn.execute("INSERT INTO task_operations(id,created_at,before_json,after_json,source,changes_json,summary) VALUES (?1,?2,?3,?4,?5,?6,?7)",params![id,repository::now(),serde_json::to_string(before)?,serde_json::to_string(after)?,source,changes,summary])?;
    Ok(())
}
fn ensure_free(conn: &Connection, start: &str, end: &str) -> Result<(), AppError> {
    let (s, e) = timeutil::validate_block_times(start, end)?;
    let blocks = repository::get_time_blocks_for_range(conn, s.date(), e.date())?;
    if blocks.iter().any(|b| {
        timeutil::parse_local(&b.start_at).is_ok_and(|v| v < e)
            && timeutil::parse_local(&b.end_at).is_ok_and(|v| v > s)
    }) {
        return Err(AppError::validation("该时间已有任务，请调整时间。"));
    }
    Ok(())
}
fn create(
    conn: &Connection,
    task_id: &str,
    title: Option<&str>,
    block_id: Option<&str>,
    start: &str,
    end: &str,
    kind: &str,
) -> Result<(), AppError> {
    let task = if repository::get_task(conn, task_id)?.is_some() {
        task_id.to_string()
    } else if let Some(title) = title {
        repository::create_task(
            conn,
            repository::TaskInput {
                tags: vec![],
                title: title.into(),
                markdown_content: String::new(),
                status: crate::models::TaskStatus::Pending,
                priority: 0,
                visibility: "private".into(),
                project_id: None,
                project_name: None,
            },
        )?
        .id
    } else {
        return Err(AppError::not_found("任务"));
    };
    let b = repository::create_time_block(
        conn,
        repository::TimeBlockInput {
            task_id: task,
            start_at: start.into(),
            end_at: end.into(),
            kind: kind.into(),
        },
    )?;
    if let Some(id) = block_id {
        if id.trim().is_empty() {
            return Err(AppError::validation("实例标识不能为空。"));
        }
        conn.execute(
            "UPDATE time_fragments SET id=?2 WHERE id=?1",
            params![b.id, id],
        )?;
    }
    Ok(())
}
fn change(conn: &Connection, c: &ScheduleChange) -> Result<(), AppError> {
    match c {
        ScheduleChange::Create {
            task_id,
            task_title,
            block_id,
            start_at,
            end_at,
            kind,
        } => {
            ensure_free(conn, start_at, end_at)?;
            create(
                conn,
                task_id,
                task_title.as_deref(),
                Some(block_id),
                start_at,
                end_at,
                kind,
            )?;
        }
        ScheduleChange::Move {
            block_id,
            new_start,
            new_end,
        } => {
            repository::move_time_block(conn, block_id, new_start, new_end)?;
        }
        ScheduleChange::Resize { block_id, new_end } => {
            repository::resize_time_block(conn, block_id, new_end)?;
        }
        ScheduleChange::Delete { block_id } => repository::delete_time_block(conn, block_id)?,
    }
    Ok(())
}
pub fn prepare(
    conn: &Connection,
    changes: Vec<ScheduleChange>,
) -> Result<ScheduleProposal, AppError> {
    if changes.is_empty() || changes.len() > 40 {
        return Err(AppError::validation("方案需包含 1 到 40 项变更。"));
    }
    let tx = crate::unit_of_work::begin(conn)?;
    let before = capture(&tx)?;
    {
        let probe = crate::unit_of_work::begin(&tx)?;
        for c in &changes {
            change(&probe, c)?;
        }
        probe.rollback()?;
    }
    let id = Uuid::new_v4().to_string();
    let at = repository::now();
    tx.execute("INSERT INTO task_proposals(id,changes_json,before_json,created_at,status) VALUES (?1,?2,?3,?4,'pending')",params![id,serde_json::to_string(&changes)?,serde_json::to_string(&before)?,at])?;
    tx.commit()?;
    Ok(ScheduleProposal {
        id,
        changes,
        created_at: at,
    })
}
pub fn apply(conn: &Connection, id: &str) -> Result<OperationResult, AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    let (json, before, status): (String, String, String) = tx.query_row(
        "SELECT changes_json,before_json,status FROM task_proposals WHERE id=?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let changes: Vec<ScheduleChange> = serde_json::from_str(&json)?;
    if status == "applied" {
        return Ok(OperationResult {
            id: id.into(),
            status: "applied".into(),
            changed_count: changes.len(),
        });
    }
    if status != "pending" {
        return Err(AppError::validation("此方案已取消或撤销。"));
    }
    let before: DomainState = serde_json::from_str(&before)?;
    if capture(&tx)? != before {
        return Err(AppError::validation("任务已改变，请重新生成方案。"));
    }
    for c in &changes {
        change(&tx, c)?;
    }
    insert_log(&tx, id, "agent", &json, &before, &capture(&tx)?)?;
    tx.execute(
        "UPDATE task_proposals SET status='applied' WHERE id=?1",
        [id],
    )?;
    tx.commit()?;
    Ok(OperationResult {
        id: id.into(),
        status: "applied".into(),
        changed_count: changes.len(),
    })
}
pub fn cancel(conn: &Connection, id: &str) -> Result<(), AppError> {
    if conn.execute(
        "UPDATE task_proposals SET status='cancelled' WHERE id=?1 AND status='pending'",
        [id],
    )? == 0
    {
        return Err(AppError::validation("方案已应用或不存在。"));
    }
    Ok(())
}
pub fn apply_user_action(
    conn: &Connection,
    input: UserScheduleAction,
) -> Result<OperationResult, AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    let before = capture(&tx)?;
    let json = serde_json::to_string(&input)?;
    let mut summary = String::new();
    match input {
        UserScheduleAction::DeleteOccurrence { instance_id, scope } => {
            let i = crate::task_core::get_instance(&tx, &instance_id)?;
            let rule = i
                .rule_id
                .ok_or_else(|| AppError::validation("此任务不是重复任务。"))?;
            match scope.as_str() {
                "this" => crate::task_recurrence::cancel_occurrence(&tx, &instance_id)?,
                "future" => crate::task_recurrence::end_series(
                    &tx,
                    &rule,
                    i.occurrence_date
                        .as_deref()
                        .ok_or_else(|| AppError::validation("实例日期缺失。"))?,
                )?,
                _ => return Err(AppError::validation("删除范围无效。")),
            }
        }
        UserScheduleAction::Create {
            task_id,
            start_at,
            end_at,
            kind,
        } => create(&tx, &task_id, None, None, &start_at, &end_at, &kind)?,
        UserScheduleAction::CreatePlanned {
            task_id,
            start_at,
            end_at,
            kind,
            require_free,
            ..
        } => {
            if require_free {
                ensure_free(&tx, &start_at, &end_at)?;
            }
            create(&tx, &task_id, None, None, &start_at, &end_at, &kind)?;
        }
        UserScheduleAction::Move {
            block_id,
            new_start,
            new_end,
        } => {
            repository::move_time_block(&tx, &block_id, &new_start, &new_end)?;
        }
        UserScheduleAction::Resize { block_id, new_end } => {
            repository::resize_time_block(&tx, &block_id, &new_end)?;
        }
        UserScheduleAction::Insert {
            target_block_id,
            inserted_block_id,
            inserted_start_at,
            inserted_end_at,
        } => {
            repository::insert_time_block(
                &tx,
                repository::InsertTimeBlockInput {
                    target_block_id,
                    inserted_block_id,
                    inserted_start_at,
                    inserted_end_at,
                },
            )?;
            summary = "插入日程并切分原安排".into();
        }
        UserScheduleAction::Complete { block_id, status } => {
            repository::update_time_block(
                &tx,
                &block_id,
                repository::TimeBlockUpdate {
                    kind: None,
                    status: Some(
                        crate::models::TimeBlockStatus::from_str(&status)
                            .map_err(AppError::validation)?,
                    ),
                },
            )?;
        }
        UserScheduleAction::Delete { block_id } => repository::delete_time_block(&tx, &block_id)?,
        UserScheduleAction::DeleteTask { task_id } => {
            let title = repository::get_task(&tx, &task_id)
                .ok()
                .flatten()
                .map(|task| task.title)
                .unwrap_or_default();
            repository::delete_task(&tx, &task_id)?;
            summary = format!("删除任务「{title}」");
        }
    }
    let after = capture(&tx)?;
    let id = Uuid::new_v4().to_string();
    insert_log_with_summary(&tx, &id, "user_action", &json, &before, &after, &summary)?;
    tx.commit()?;
    Ok(OperationResult {
        id,
        status: "applied".into(),
        changed_count: 1,
    })
}
pub fn apply_user_creation(
    conn: &Connection,
    input: UserScheduleAction,
) -> Result<Vec<crate::models::TimeBlock>, AppError> {
    let before = repository::list_time_blocks(conn)?
        .into_iter()
        .map(|b| b.id)
        .collect::<std::collections::HashSet<_>>();
    apply_user_action(conn, input)?;
    Ok(repository::list_time_blocks(conn)?
        .into_iter()
        .filter(|b| !before.contains(&b.id))
        .collect())
}
fn undo_source(conn: &Connection, id: &str, source: &str) -> Result<OperationResult, AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    let (before, after, undone, actual): (String, String, bool, String) = tx.query_row(
        "SELECT before_json,after_json,undone,source FROM task_operations WHERE id=?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    if undone || actual != source {
        return Err(AppError::validation("此操作不能撤销。"));
    }
    let expected: DomainState = serde_json::from_str(&after)?;
    if capture(&tx)? != expected {
        return Err(AppError::validation("任务已有后续修改，不能覆盖撤销。"));
    }
    restore(&tx, serde_json::from_str(&before)?)?;
    tx.execute("UPDATE task_operations SET undone=1 WHERE id=?1", [id])?;
    tx.execute(
        "UPDATE task_proposals SET status='undone' WHERE id=?1",
        [id],
    )?;
    tx.commit()?;
    Ok(OperationResult {
        id: id.into(),
        status: "undone".into(),
        changed_count: 1,
    })
}
pub fn undo(conn: &Connection, id: &str) -> Result<OperationResult, AppError> {
    undo_source(conn, id, "agent")
}
pub fn undo_user_action(conn: &Connection, id: &str) -> Result<OperationResult, AppError> {
    undo_source(conn, id, "user_action")
}
pub fn list_reversible(conn: &Connection) -> Result<Vec<ReversibleOperation>, AppError> {
    let state = capture(conn)?;
    let mut q=conn.prepare("SELECT id,changes_json,created_at,after_json FROM task_operations WHERE source='agent' AND undone=0 ORDER BY rowid DESC LIMIT 100")?;
    let rows = q
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut result = Vec::new();
    for (id, json, at, after) in rows {
        if serde_json::from_str::<DomainState>(&after)? == state {
            result.push(ReversibleOperation {
                id,
                changes: serde_json::from_str(&json)?,
                applied_at: at,
            });
        }
    }
    Ok(result)
}
pub fn list_operation_history(conn: &Connection) -> Result<Vec<OperationHistoryEntry>, AppError> {
    let state = capture(conn)?;
    let mut q=conn.prepare("SELECT id,source,summary,created_at,after_json,undone FROM task_operations WHERE source IN ('agent','user_action') ORDER BY rowid DESC LIMIT 100")?;
    let rows = q
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, bool>(5)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut result = Vec::new();
    for (id, source, summary, at, after, undone) in rows {
        result.push(OperationHistoryEntry {
            id,
            source,
            summary,
            applied_at: at,
            reversible: !undone && serde_json::from_str::<DomainState>(&after)? == state,
        });
    }
    Ok(result)
}
