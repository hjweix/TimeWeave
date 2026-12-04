//! Application read models over the unified task domain. No duplicate task/block status is stored.
use crate::{
    error::AppError,
    models::*,
    task_core,
    task_recurrence::{self, RepeatRule},
    timeutil,
};
use chrono::{Duration, NaiveDate, NaiveDateTime, NaiveTime};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;
const SNAP_MINUTES: i64 = 5;
pub const PREF_DOCK_ICON_HIDDEN: &str = "dock_icon_hidden";
pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}
fn ids(conn: &Connection, sql: &str) -> Result<Vec<String>, AppError> {
    let mut q = conn.prepare(sql)?;
    let rows = q
        .query_map([], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}
fn pending_instance(conn: &Connection, task: &str) -> Result<String, AppError> {
    task_core::today_instance(conn, task, &timeutil::today_local().to_string())?
        .ok_or_else(|| AppError::validation("今天没有可操作的未完成实例，请在日历中选择具体日期。"))
}
fn instance_for_day(conn: &Connection, task: &str, day: &str) -> Result<String, AppError> {
    task_core::today_instance(conn, task, day)?
        .ok_or_else(|| AppError::validation("所选日期没有未完成任务。"))
}
fn validate_block_kind(kind: &str) -> Result<(), AppError> {
    if ["focus", "meeting", "interruption", "break", "routine"].contains(&kind) {
        Ok(())
    } else {
        Err(AppError::validation("未知类型。"))
    }
}
#[derive(Debug)]
pub struct TaskInput {
    pub tags: Vec<String>,
    pub title: String,
    pub markdown_content: String,
    pub status: TaskStatus,
    pub priority: i64,
    pub visibility: String,
    pub project_id: Option<String>,
    pub project_name: Option<String>,
}
#[derive(Debug, Default)]
pub struct TaskUpdate {
    pub title: Option<String>,
    pub markdown_content: Option<String>,
    pub status: Option<TaskStatus>,
    pub priority: Option<i64>,
    pub visibility: Option<String>,
}

fn normalize_project_name(value: &str) -> Result<(String, String), AppError> {
    let name = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err(AppError::validation("项目名称不能为空。"));
    }
    if name.chars().count() > 40 {
        return Err(AppError::validation("项目名称不能超过 40 个字符。"));
    }
    let key = name.to_lowercase();
    Ok((name, key))
}

fn get_or_create_project(conn: &Connection, value: &str) -> Result<ProjectRef, AppError> {
    let (name, key) = normalize_project_name(value)?;
    if let Some(project) = conn
        .query_row(
            "SELECT id,name FROM projects WHERE name_key=?1",
            [&key],
            |r| {
                Ok(ProjectRef {
                    id: r.get(0)?,
                    name: r.get(1)?,
                })
            },
        )
        .optional()?
    {
        return Ok(project);
    }
    let id = Uuid::new_v4().to_string();
    let at = now();
    match conn.execute(
        "INSERT INTO projects(id,name,name_key,created_at,updated_at) VALUES (?1,?2,?3,?4,?4)",
        params![id, name, key, at],
    ) {
        Ok(_) => Ok(ProjectRef { id, name }),
        Err(error) if is_unique_violation(&error) => conn
            .query_row(
                "SELECT id,name FROM projects WHERE name_key=?1",
                [&key],
                |r| {
                    Ok(ProjectRef {
                        id: r.get(0)?,
                        name: r.get(1)?,
                    })
                },
            )
            .map_err(Into::into),
        Err(error) => Err(error.into()),
    }
}

fn is_unique_violation(error: &rusqlite::Error) -> bool {
    matches!(
        error,
        rusqlite::Error::SqliteFailure(inner, _)
            if inner.code == rusqlite::ErrorCode::ConstraintViolation
    )
}

fn resolve_project(
    conn: &Connection,
    project_id: Option<&str>,
    project_name: Option<&str>,
) -> Result<Option<ProjectRef>, AppError> {
    if let Some(id) = project_id.map(str::trim).filter(|id| !id.is_empty()) {
        return conn
            .query_row("SELECT id,name FROM projects WHERE id=?1", [id], |r| {
                Ok(ProjectRef {
                    id: r.get(0)?,
                    name: r.get(1)?,
                })
            })
            .optional()?
            .map(Some)
            .ok_or_else(|| AppError::not_found("项目"));
    }
    if let Some(name) = project_name.filter(|name| !name.trim().is_empty()) {
        return get_or_create_project(conn, name).map(Some);
    }
    Ok(None)
}

pub fn list_projects(conn: &Connection) -> Result<Vec<Project>, AppError> {
    let mut q = conn.prepare(
        "SELECT id,name,created_at,updated_at FROM projects WHERE archived=0 ORDER BY name,id",
    )?;
    let rows = q.query_map([], |r| {
        Ok(Project {
            id: r.get(0)?,
            name: r.get(1)?,
            created_at: r.get(2)?,
            updated_at: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn set_task_project(
    conn: &Connection,
    id: &str,
    project_id: Option<&str>,
    project_name: Option<&str>,
) -> Result<Task, AppError> {
    get_task(conn, id)?.ok_or_else(|| AppError::not_found("任务"))?;
    let project = resolve_project(conn, project_id, project_name)?;
    conn.execute(
        "UPDATE task_definitions SET project_id=?2,updated_at=?3 WHERE id=?1",
        params![id, project.map(|p| p.id), now()],
    )?;
    get_task(conn, id)?.ok_or_else(|| AppError::not_found("任务"))
}

pub fn create_task(conn: &Connection, input: TaskInput) -> Result<Task, AppError> {
    if !["private", "shareable"].contains(&input.visibility.as_str()) {
        return Err(AppError::validation("隐私设置无效。"));
    }
    let tx = crate::unit_of_work::begin(conn)?;
    let project = resolve_project(
        &tx,
        input.project_id.as_deref(),
        input.project_name.as_deref(),
    )?;
    let (task, instance) =
        task_core::create_task(&tx, &input.title, input.priority, &input.tags, &now())?;
    tx.execute(
        "UPDATE task_definitions SET markdown_content=?2,visibility=?3,project_id=?4 WHERE id=?1",
        params![
            task.id,
            input.markdown_content,
            input.visibility,
            project.map(|p| p.id)
        ],
    )?;
    if input.status == TaskStatus::Completed {
        task_core::complete_instance(&tx, &instance.id, true, &now())?;
    }
    let result = get_task(&tx, &task.id)?.ok_or_else(|| AppError::not_found("任务"))?;
    tx.commit()?;
    Ok(result)
}
pub fn get_task(conn: &Connection, id: &str) -> Result<Option<Task>, AppError> {
    let result=conn.query_row("SELECT t.id,t.title,t.markdown_content,t.priority,t.visibility,t.sort_order,t.created_at,t.updated_at,t.archived,p.id,p.name FROM task_definitions t LEFT JOIN projects p ON p.id=t.project_id WHERE t.id=?1",[id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,i64>(3)?,r.get::<_,String>(4)?,r.get::<_,i64>(5)?,r.get::<_,String>(6)?,r.get::<_,String>(7)?,r.get::<_,bool>(8)?,r.get::<_,Option<String>>(9)?,r.get::<_,Option<String>>(10)?))).optional()?;
    let Some((
        id,
        title,
        markdown_content,
        priority,
        visibility,
        inbox_sort_order,
        created_at,
        updated_at,
        archived,
        project_id,
        project_name,
    )) = result
    else {
        return Ok(None);
    };
    let pending: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM task_instances WHERE task_id=?1 AND state='pending')",
        [&id],
        |r| r.get(0),
    )?;
    let enabled:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM repeat_rules r WHERE task_id=?1 AND enabled=1 AND (end_date IS NULL OR end_date>=?2) AND (max_occurrences IS NULL OR (SELECT count(*) FROM task_instances i WHERE i.rule_id=r.id)<max_occurrences))",params![id,timeutil::today_local().to_string()],|r|r.get(0))?;
    let completed_at: Option<String> = conn.query_row(
        "SELECT max(completed_at) FROM task_instances WHERE task_id=?1",
        [&id],
        |r| r.get(0),
    )?;
    let unscheduled:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM task_instances i WHERE task_id=?1 AND state='pending' AND NOT EXISTS(SELECT 1 FROM time_fragments f WHERE f.instance_id=i.id))",[&id],|r|r.get(0))?;
    let status = if archived {
        TaskStatus::Cancelled
    } else if !pending && !enabled && completed_at.is_some() {
        TaskStatus::Completed
    } else if !pending && !enabled {
        TaskStatus::Cancelled
    } else {
        TaskStatus::Pending
    };
    let mut q = conn.prepare("SELECT tag FROM task_tags WHERE task_id=?1 ORDER BY tag")?;
    let tags = q
        .query_map([&id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    let recurring: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM repeat_rules WHERE task_id=?1)",
        [&id],
        |r| r.get(0),
    )?;
    let today:Option<(String,String)>=conn.query_row("SELECT id,state FROM task_instances WHERE task_id=?1 AND (rule_id IS NULL OR occurrence_date=?2) ORDER BY id LIMIT 1",params![id,timeutil::today_local().to_string()],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    let today_instance_id = today.as_ref().map(|v| v.0.clone());
    let today_state = today.map(|v| v.1);
    let today_fragment_count = if let Some(instance) = &today_instance_id {
        conn.query_row(
            "SELECT count(*) FROM time_fragments WHERE instance_id=?1",
            [instance],
            |r| r.get(0),
        )?
    } else {
        0
    };
    Ok(Some(Task {
        id,
        title,
        markdown_content,
        status,
        priority,
        visibility,
        created_at,
        updated_at,
        completed_at,
        inbox_sort_order,
        tags,
        unscheduled,
        recurring,
        today_instance_id,
        today_state,
        today_fragment_count,
        project: project_id.map(|id| ProjectRef {
            id,
            name: project_name.unwrap_or_default(),
        }),
    }))
}
pub fn list_tasks(conn: &Connection, status: Option<TaskStatus>) -> Result<Vec<Task>, AppError> {
    let mut tasks = Vec::new();
    for id in ids(
        conn,
        "SELECT id FROM task_definitions ORDER BY sort_order,created_at,id",
    )? {
        if let Some(t) = get_task(conn, &id)? {
            if status.is_none_or(|s| s == t.status) {
                tasks.push(t);
            }
        }
    }
    Ok(tasks)
}
pub fn update_task(conn: &Connection, id: &str, input: TaskUpdate) -> Result<Task, AppError> {
    let old = get_task(conn, id)?.ok_or_else(|| AppError::not_found("任务"))?;
    let title = input.title.unwrap_or(old.title);
    let priority = input.priority.unwrap_or(old.priority);
    let visibility = input.visibility.unwrap_or(old.visibility);
    if title.trim().is_empty()
        || !(0..=3).contains(&priority)
        || !["private", "shareable"].contains(&visibility.as_str())
    {
        return Err(AppError::validation("任务属性无效。"));
    }
    let tx = crate::unit_of_work::begin(conn)?;
    tx.execute("UPDATE task_definitions SET title=?2,markdown_content=?3,priority=?4,visibility=?5,updated_at=?6 WHERE id=?1",params![id,title.trim(),input.markdown_content.unwrap_or(old.markdown_content),priority,visibility,now()])?;
    if let Some(status) = input.status {
        match status {
            TaskStatus::Completed => {
                set_task_completed(&tx, id, true)?;
            }
            TaskStatus::Cancelled => {
                tx.execute("UPDATE task_definitions SET archived=1 WHERE id=?1", [id])?;
            }
            _ => {}
        }
    }
    let task = get_task(&tx, id)?.ok_or_else(|| AppError::not_found("任务"))?;
    tx.commit()?;
    Ok(task)
}
pub fn delete_task(conn: &Connection, id: &str) -> Result<(), AppError> {
    if conn.execute("DELETE FROM task_definitions WHERE id=?1", [id])? == 0 {
        return Err(AppError::not_found("任务"));
    }
    Ok(())
}
pub fn set_task_completed(conn: &Connection, id: &str, completed: bool) -> Result<Task, AppError> {
    let today = timeutil::today_local().to_string();
    let instance:Option<String>=conn.query_row("SELECT id FROM task_instances WHERE task_id=?1 AND (rule_id IS NULL OR occurrence_date=?2) AND state!='cancelled' ORDER BY id LIMIT 1",params![id,today],|r|r.get(0)).optional()?;
    let instance = instance
        .ok_or_else(|| AppError::validation("今天没有执行实例，请在日历中操作具体日期。"))?;
    let parts = task_core::fragments(conn, &instance)?;
    if completed && parts.len() > 1 {
        return Err(AppError::validation("任务已切分，请逐段完成。"));
    }
    task_core::complete_instance(conn, &instance, completed, &now())?;
    get_task(conn, id)?.ok_or_else(|| AppError::not_found("任务"))
}
pub fn reorder_inbox_tasks(conn: &Connection, task_ids: &[String]) -> Result<(), AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    for (n, id) in task_ids.iter().enumerate() {
        tx.execute(
            "UPDATE task_definitions SET sort_order=?2 WHERE id=?1",
            params![id, n as i64],
        )?;
    }
    tx.commit()?;
    Ok(())
}
pub fn set_task_planned_day(
    conn: &Connection,
    task: &str,
    day: Option<&str>,
) -> Result<(), AppError> {
    let id = if let Some(d) = day {
        timeutil::parse_date(d)?;
        instance_for_day(conn, task, d)?
    } else {
        pending_instance(conn, task)?
    };
    task_core::set_planned_day(conn, &id, day, &now())?;
    Ok(())
}
pub fn remove_task_planned_day_if_matches(
    conn: &Connection,
    task: &str,
    expected: &str,
) -> Result<(), AppError> {
    let id = instance_for_day(conn, task, expected)?;
    let i = task_core::get_instance(conn, &id)?;
    if i.planned_day.as_deref() != Some(expected) {
        return Err(AppError::validation("待安排日期已改变，请刷新。"));
    }
    task_core::set_planned_day(conn, &id, None, &now())?;
    Ok(())
}
pub fn list_task_planned_days(
    conn: &Connection,
    today: &str,
    day: &str,
) -> Result<Vec<String>, AppError> {
    timeutil::parse_date(day)?;
    timeutil::parse_date(today)?;
    conn.execute(
        "UPDATE task_instances SET planned_day=?1 WHERE planned_day<?1 AND state='pending'",
        [today],
    )?;
    let mut q=conn.prepare("SELECT DISTINCT task_id FROM task_instances WHERE planned_day=?1 AND state='pending' ORDER BY task_id")?;
    let result = q
        .query_map([day], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(result)
}

#[derive(Debug)]
pub struct TimeBlockInput {
    pub task_id: String,
    pub start_at: String,
    pub end_at: String,
    pub kind: String,
}
#[derive(Debug, Default)]
pub struct TimeBlockUpdate {
    pub kind: Option<String>,
    pub status: Option<TimeBlockStatus>,
}
#[derive(Debug)]
pub struct InsertTimeBlockInput {
    pub target_block_id: String,
    pub inserted_block_id: String,
    pub inserted_start_at: String,
    pub inserted_end_at: String,
}
#[derive(Debug)]
pub struct ScheduledTaskInput {
    pub task: TaskInput,
    pub start_at: String,
    pub end_at: String,
    pub kind: String,
    pub recurrence: Option<RecurringScheduleInput>,
    pub insert_into_block_id: Option<String>,
}
#[derive(Debug, Clone)]
pub struct RecurringScheduleInput {
    pub enabled: bool,
    pub weekdays: i64,
    pub start_time: String,
    pub end_time: String,
    pub start_date: String,
    pub end_date: Option<String>,
    pub mode: String,
    pub cadence: String,
    pub interval: i64,
    pub max_occurrences: Option<i64>,
}
#[derive(Debug, Clone)]
pub struct ScheduleRuleInput {
    pub task_id: String,
    pub enabled: bool,
    pub weekdays: i64,
    pub start_time: String,
    pub end_time: String,
    pub start_date: String,
    pub end_date: Option<String>,
    pub mode: String,
    pub cadence: String,
    pub interval: i64,
    pub max_occurrences: Option<i64>,
}
fn fragment_instance(conn: &Connection, id: &str) -> Result<String, AppError> {
    Ok(conn.query_row(
        "SELECT instance_id FROM time_fragments WHERE id=?1",
        [id],
        |r| r.get(0),
    )?)
}
pub fn get_block(conn: &Connection, id: &str) -> Result<Option<TimeBlock>, AppError> {
    let row=conn.query_row("SELECT f.instance_id,f.start_at,f.end_at,f.kind,f.completed_at FROM time_fragments f WHERE f.id=?1",[id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,Option<String>>(4)?))).optional()?;
    let Some((instance_id, start_at, end_at, kind, completed)) = row else {
        return Ok(None);
    };
    let i = task_core::get_instance(conn, &instance_id)?;
    if i.state == "cancelled" {
        return Ok(None);
    }
    let t = get_task(conn, &i.task_id)?.ok_or_else(|| AppError::not_found("任务"))?;
    let mut group = None;
    let mut available = false;
    let mut reason = None;
    let mut q = conn.prepare(
        "SELECT id,expected_json FROM split_snapshots WHERE instance_id=?1 ORDER BY rowid DESC",
    )?;
    let rows = q
        .query_map([&instance_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for (g, json) in rows {
        let v: serde_json::Value = serde_json::from_str(&json)?;
        if v["source"]["fragments"]
            .as_array()
            .is_some_and(|a| a.iter().any(|f| f["id"] == id))
        {
            group = Some(g);
            let actual = serde_json::json!({"instance":i,"fragments":task_core::fragments(conn,&instance_id)?});
            let insertion = v["insertion_id"].as_str().unwrap_or("");
            let exists: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM time_fragments WHERE id=?1)",
                [insertion],
                |r| r.get(0),
            )?;
            available = actual == v["source"] && !exists;
            reason = if available {
                None
            } else {
                Some(
                    if exists {
                        "仍有插入任务"
                    } else {
                        "原片段已修改或执行"
                    }
                    .into(),
                )
            };
            break;
        }
    }
    Ok(Some(TimeBlock {
        instance_id: instance_id.clone(),
        fragment_count: task_core::fragments(conn, &instance_id)?.len(),
        id: id.into(),
        task_id: i.task_id,
        task_title: t.title,
        task_status: if i.state == "completed" {
            TaskStatus::Completed
        } else {
            TaskStatus::Pending
        },
        kind,
        start_at,
        end_at,
        status: if completed.is_some() {
            TimeBlockStatus::Completed
        } else {
            TimeBlockStatus::Planned
        },
        sort_order: 0,
        created_at: t.created_at,
        updated_at: t.updated_at,
        schedule_rule_id: i.rule_id.clone(),
        rule_occurrence_at: i.occurrence_date,
        rule_revision: None,
        rule_managed: i.rule_id.is_some(),
        split_group_id: group,
        split_merge_available: available,
        split_merge_reason: reason,
        project: t.project,
    }))
}
pub fn list_time_blocks(conn: &Connection) -> Result<Vec<TimeBlock>, AppError> {
    let mut result = Vec::new();
    for id in ids(conn, "SELECT id FROM time_fragments ORDER BY start_at,id")? {
        if let Some(b) = get_block(conn, &id)? {
            result.push(b);
        }
    }
    Ok(result)
}
pub fn get_time_blocks_for_day(
    conn: &Connection,
    date: NaiveDate,
) -> Result<Vec<TimeBlock>, AppError> {
    get_time_blocks_for_range(conn, date, date)
}
pub fn get_time_blocks_for_range(
    conn: &Connection,
    start: NaiveDate,
    end: NaiveDate,
) -> Result<Vec<TimeBlock>, AppError> {
    if end < start {
        return Err(AppError::validation("日期范围无效。"));
    }
    let left = timeutil::day_start(start);
    let right = timeutil::day_end(end);
    Ok(list_time_blocks(conn)?
        .into_iter()
        .filter(|b| {
            timeutil::parse_local(&b.start_at).is_ok_and(|s| s < right)
                && timeutil::parse_local(&b.end_at).is_ok_and(|e| e > left)
        })
        .collect())
}
pub fn create_time_block(conn: &Connection, input: TimeBlockInput) -> Result<TimeBlock, AppError> {
    let date = timeutil::parse_local(&input.start_at)?.date().to_string();
    let id = instance_for_day(conn, &input.task_id, &date)?;
    let (f, _) = task_core::schedule(
        conn,
        &id,
        &input.start_at,
        &input.end_at,
        &input.kind,
        &now(),
    )?;
    get_block(conn, &f.id)?.ok_or_else(|| AppError::not_found("时间片段"))
}
pub fn update_time_block(
    conn: &Connection,
    id: &str,
    input: TimeBlockUpdate,
) -> Result<TimeBlock, AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    if let Some(kind) = input.kind {
        validate_block_kind(&kind)?;
        tx.execute(
            "UPDATE time_fragments SET kind=?2 WHERE id=?1",
            params![id, kind],
        )?;
    }
    if let Some(status) = input.status {
        match status {
            TimeBlockStatus::Completed => {
                task_core::complete_fragment(&tx, id, true, &now())?;
            }
            TimeBlockStatus::Planned => {
                task_core::complete_fragment(&tx, id, false, &now())?;
            }
            TimeBlockStatus::Cancelled => {
                return Err(AppError::validation("请删除此时间片段。"));
            }
        }
    }
    let result = get_block(&tx, id)?.ok_or_else(|| AppError::not_found("时间片段"))?;
    tx.commit()?;
    Ok(result)
}
pub fn move_time_block(
    conn: &Connection,
    id: &str,
    start: &str,
    end: &str,
) -> Result<TimeBlock, AppError> {
    let (start, end) = timeutil::validate_block_times(start, end)?;
    let instance = fragment_instance(conn, id)?;
    if task_core::get_instance(conn, &instance)?.state != "pending" {
        return Err(AppError::validation("请先恢复已完成任务。"));
    }
    conn.execute(
        "UPDATE time_fragments SET start_at=?2,end_at=?3 WHERE id=?1",
        params![
            id,
            timeutil::format_local(start),
            timeutil::format_local(end)
        ],
    )?;
    get_block(conn, id)?.ok_or_else(|| AppError::not_found("时间片段"))
}
pub fn resize_time_block(conn: &Connection, id: &str, end: &str) -> Result<TimeBlock, AppError> {
    let b = get_block(conn, id)?.ok_or_else(|| AppError::not_found("时间片段"))?;
    move_time_block(conn, id, &b.start_at, end)
}
pub fn delete_time_block(conn: &Connection, id: &str) -> Result<(), AppError> {
    task_core::remove_fragment(conn, id, &now())?;
    Ok(())
}
pub fn insert_time_block(
    conn: &Connection,
    input: InsertTimeBlockInput,
) -> Result<TimeBlock, AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    move_time_block(
        &tx,
        &input.inserted_block_id,
        &input.inserted_start_at,
        &input.inserted_end_at,
    )?;
    task_core::split_around(
        &tx,
        &input.target_block_id,
        &input.inserted_block_id,
        &now(),
    )?;
    let result =
        get_block(&tx, &input.inserted_block_id)?.ok_or_else(|| AppError::not_found("插入任务"))?;
    tx.commit()?;
    Ok(result)
}
pub fn merge_split_group(conn: &Connection, id: &str) -> Result<TimeBlock, AppError> {
    let instance: String = conn.query_row(
        "SELECT instance_id FROM split_snapshots WHERE id=?1",
        [id],
        |r| r.get(0),
    )?;
    task_core::merge_split(conn, id, &now())?;
    let f = task_core::fragments(conn, &instance)?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("合并片段"))?;
    get_block(conn, &f.id)?.ok_or_else(|| AppError::not_found("合并片段"))
}
fn rule_projection(r: RepeatRule) -> Result<ScheduleRule, AppError> {
    let time = NaiveTime::parse_from_str(&r.start_time, "%H:%M")
        .map_err(|_| AppError::InvalidTime(r.start_time.clone()))?;
    let end = (NaiveDate::from_ymd_opt(2026, 1, 1).unwrap().and_time(time)
        + Duration::minutes(r.duration_minutes))
    .format("%H:%M")
    .to_string();
    Ok(ScheduleRule {
        id: r.id,
        task_id: r.task_id,
        enabled: r.enabled,
        weekdays: r.weekdays,
        start_time: r.start_time,
        end_time: end,
        start_date: r.start_date,
        end_date: r.end_date,
        mode: "fixed_slot".into(),
        cadence: r.cadence,
        interval: r.interval,
        max_occurrences: r.max_occurrences,
        window_start: None,
        window_end: None,
        duration_minutes: None,
        revision: 1,
        generated_until: None,
        created_at: String::new(),
        updated_at: String::new(),
    })
}
pub fn list_schedule_rules(
    conn: &Connection,
    task: Option<&str>,
) -> Result<Vec<ScheduleRule>, AppError> {
    let mut result = Vec::new();
    for id in ids(conn, "SELECT id FROM repeat_rules ORDER BY start_date,id")? {
        let r = task_recurrence::get_rule(conn, &id)?;
        if task.is_none_or(|t| t == r.task_id) {
            result.push(rule_projection(r)?);
        }
    }
    Ok(result)
}

fn core_rule(id: String, input: &ScheduleRuleInput) -> Result<RepeatRule, AppError> {
    if input.mode != "fixed_slot" {
        return Err(AppError::validation("只支持固定重复，时间窗口候选已移除。"));
    }
    let start = NaiveTime::parse_from_str(&input.start_time, "%H:%M")
        .map_err(|_| AppError::InvalidTime(input.start_time.clone()))?;
    let end = NaiveTime::parse_from_str(&input.end_time, "%H:%M")
        .map_err(|_| AppError::InvalidTime(input.end_time.clone()))?;
    Ok(RepeatRule {
        id,
        task_id: input.task_id.clone(),
        enabled: input.enabled,
        cadence: input.cadence.clone(),
        interval: input.interval,
        weekdays: input.weekdays,
        start_date: input.start_date.clone(),
        end_date: input.end_date.clone(),
        start_time: input.start_time.clone(),
        duration_minutes: (end - start).num_minutes(),
        max_occurrences: input.max_occurrences,
    })
}
pub fn create_schedule_rule(
    conn: &Connection,
    input: ScheduleRuleInput,
) -> Result<ScheduleRule, AppError> {
    create_schedule_rule_with_initial_block(conn, input, None)
}
pub fn create_schedule_rule_with_initial_block(
    conn: &Connection,
    input: ScheduleRuleInput,
    initial: Option<&str>,
) -> Result<ScheduleRule, AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    let rule = core_rule(Uuid::new_v4().to_string(), &input)?;
    if let Some(id) = initial {
        let b = get_block(&tx, id)?.ok_or_else(|| AppError::not_found("首个实例"))?;
        if b.task_id != input.task_id {
            return Err(AppError::validation("首个实例不属于此任务。"));
        }
    }
    task_recurrence::create_rule(&tx, &rule)?;
    task_recurrence::generate(
        &tx,
        &rule.id,
        &(timeutil::today_local() + Duration::days(90)).to_string(),
    )?;
    let result = rule_projection(rule)?;
    tx.commit()?;
    Ok(result)
}

pub fn update_schedule_rule_for_date(
    conn: &Connection,
    id: &str,
    input: ScheduleRuleInput,
    from: NaiveDate,
) -> Result<ScheduleRule, AppError> {
    let old = task_recurrence::get_rule(conn, id)?;
    if old.task_id != input.task_id {
        return Err(AppError::validation("不能更换重复任务。"));
    }
    let rule = core_rule(id.into(), &input)?;
    task_recurrence::validate(&rule)?;
    let tx = crate::unit_of_work::begin(conn)?;
    // Cancelled exceptions and completed records survive; only replace pending future instances.
    tx.execute(
        "DELETE FROM task_instances WHERE rule_id=?1 AND occurrence_date>=?2 AND state='pending'",
        params![id, from.to_string()],
    )?;
    tx.execute("UPDATE repeat_rules SET cadence=?2,interval=?3,weekdays=?4,start_date=?5,end_date=?6,start_time=?7,duration_minutes=?8,max_occurrences=?9,enabled=?10 WHERE id=?1",params![id,rule.cadence,rule.interval,rule.weekdays,rule.start_date,rule.end_date,rule.start_time,rule.duration_minutes,rule.max_occurrences,rule.enabled])?;
    task_recurrence::generate_from(
        &tx,
        id,
        &from.to_string(),
        &(from + Duration::days(90)).to_string(),
    )?;
    let result = rule_projection(rule)?;
    tx.commit()?;
    Ok(result)
}
pub fn delete_schedule_rule(conn: &Connection, id: &str) -> Result<(), AppError> {
    task_recurrence::end_series(conn, id, &timeutil::today_local().to_string())
}
pub fn refresh_schedule_rules(conn: &Connection) -> Result<(), AppError> {
    refresh_schedule_rules_for_date(conn, timeutil::today_local())
}
pub fn refresh_schedule_rules_for_date(
    conn: &Connection,
    today: NaiveDate,
) -> Result<(), AppError> {
    for id in ids(conn, "SELECT id FROM repeat_rules WHERE enabled=1")? {
        task_recurrence::generate(conn, &id, &(today + Duration::days(90)).to_string())?;
    }
    Ok(())
}
pub fn create_scheduled_task(
    conn: &Connection,
    input: ScheduledTaskInput,
) -> Result<ScheduledTaskResult, AppError> {
    create_scheduled_task_for_date(conn, input, timeutil::today_local())
}
pub fn create_scheduled_task_for_date(
    conn: &Connection,
    input: ScheduledTaskInput,
    _today: NaiveDate,
) -> Result<ScheduledTaskResult, AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    let task = create_task(&tx, input.task)?;
    let block = create_time_block(
        &tx,
        TimeBlockInput {
            task_id: task.id.clone(),
            start_at: input.start_at,
            end_at: input.end_at,
            kind: input.kind,
        },
    )?;
    let rule = if let Some(r) = input.recurrence.filter(|r| r.enabled) {
        Some(create_schedule_rule_with_initial_block(
            &tx,
            ScheduleRuleInput {
                task_id: task.id.clone(),
                enabled: r.enabled,
                weekdays: r.weekdays,
                start_time: r.start_time,
                end_time: r.end_time,
                start_date: r.start_date,
                end_date: r.end_date,
                mode: r.mode,
                cadence: r.cadence,
                interval: r.interval,
                max_occurrences: r.max_occurrences,
            },
            Some(&block.id),
        )?)
    } else {
        None
    };
    if let Some(target) = input.insert_into_block_id {
        task_core::split_around(&tx, &target, &block.id, &now())?;
    }
    let result = ScheduledTaskResult {
        task: get_task(&tx, &task.id)?.unwrap(),
        time_block: get_block(&tx, &block.id)?.unwrap(),
        schedule_rule: rule,
    };
    tx.commit()?;
    Ok(result)
}
pub fn list_tags(conn: &Connection) -> Result<Vec<Tag>, AppError> {
    let mut q = conn.prepare("SELECT DISTINCT tag FROM task_tags ORDER BY tag")?;
    let rows = q
        .query_map([], |r| {
            let name: String = r.get(0)?;
            Ok(Tag {
                id: name.clone(),
                name,
                color: None,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}
pub fn set_task_tags(conn: &Connection, id: &str, tags: &[String]) -> Result<(), AppError> {
    get_task(conn, id)?.ok_or_else(|| AppError::not_found("任务"))?;
    let tx = crate::unit_of_work::begin(conn)?;
    tx.execute("DELETE FROM task_tags WHERE task_id=?1", [id])?;
    let tags: HashSet<&str> = tags
        .iter()
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .collect();
    for tag in tags {
        tx.execute(
            "INSERT INTO task_tags(task_id,tag) VALUES (?1,?2)",
            params![id, tag],
        )?;
    }
    tx.commit()?;
    Ok(())
}
pub fn list_tasks_by_day(conn: &Connection, date: NaiveDate) -> Result<Vec<Task>, AppError> {
    let ids: HashSet<String> = get_time_blocks_for_day(conn, date)?
        .into_iter()
        .map(|b| b.task_id)
        .collect();
    Ok(list_tasks(conn, None)?
        .into_iter()
        .filter(|t| ids.contains(&t.id))
        .collect())
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleSearchResult {
    pub id: String,
    pub task_title: String,
    pub start_at: String,
    pub end_at: String,
    pub status: String,
}
pub fn search_schedule(
    conn: &Connection,
    keyword: &str,
    offset: u32,
) -> Result<Vec<ScheduleSearchResult>, AppError> {
    let keyword = keyword.trim().to_lowercase();
    if keyword.is_empty() {
        return Ok(Vec::new());
    }
    let tasks: HashMap<String, Task> = list_tasks(conn, None)?
        .into_iter()
        .map(|t| (t.id.clone(), t))
        .collect();
    let mut results: Vec<_> = list_time_blocks(conn)?
        .into_iter()
        .filter(|b| {
            tasks.get(&b.task_id).is_some_and(|t| {
                format!("{} {} {}", t.title, t.markdown_content, t.tags.join(" "))
                    .to_lowercase()
                    .contains(&keyword)
            })
        })
        .map(|b| ScheduleSearchResult {
            id: b.id,
            task_title: b.task_title,
            start_at: b.start_at,
            end_at: b.end_at,
            status: b.status.as_str().into(),
        })
        .collect();
    results.sort_by(|a, b| b.start_at.cmp(&a.start_at).then(b.id.cmp(&a.id)));
    Ok(results.into_iter().skip(offset as usize).take(51).collect())
}
pub fn build_daily_summary(conn: &Connection, date: NaiveDate) -> Result<DailySummary, AppError> {
    let day_label = if date == timeutil::today_local() {
        "今天".to_owned()
    } else {
        format!("{date} ")
    };
    let blocks = get_time_blocks_for_day(conn, date)?;
    let mut instances = HashMap::new();
    for b in &blocks {
        let id = fragment_instance(conn, &b.id)?;
        instances.insert(id.clone(), task_core::get_instance(conn, &id)?.state);
    }
    let count = instances.len() as i64;
    let completed = instances
        .values()
        .filter(|s| s.as_str() == "completed")
        .count() as i64;
    let duration = |kind: Option<&str>| -> i64 {
        blocks
            .iter()
            .filter(|b| kind.is_none_or(|k| k == b.kind))
            .map(|b| {
                let start = timeutil::parse_local(&b.start_at)
                    .unwrap()
                    .max(timeutil::day_start(date));
                let end = timeutil::parse_local(&b.end_at)
                    .unwrap()
                    .min(timeutil::day_end(date));
                (end - start).num_minutes().max(0)
            })
            .sum()
    };
    let mut timeline = Vec::new();
    for b in &blocks {
        timeline.push(TimelineItem {
            instance_id: b.instance_id.clone(),
            instance_status: b.task_status,
            id: b.id.clone(),
            task_id: b.task_id.clone(),
            task_title: b.task_title.clone(),
            kind: b.kind.clone(),
            start_at: b.start_at.clone(),
            end_at: b.end_at.clone(),
            status: b.status,
            visibility: get_task(conn, &b.task_id)?
                .map(|t| t.visibility)
                .unwrap_or_else(|| "private".into()),
        });
    }
    Ok(DailySummary {
        date: date.to_string(),
        scheduled_item_count: count,
        completed_item_count: completed,
        completion_rate: if count > 0 {
            completed as f64 / count as f64 * 100.0
        } else {
            0.0
        },
        scheduled_duration_minutes: duration(None),
        planned_focus_minutes: duration(Some("focus")),
        planned_interruption_minutes: duration(Some("interruption")),
        longest_planned_focus_minutes: blocks
            .iter()
            .filter(|b| b.kind == "focus")
            .map(|b| timeutil::duration_minutes(&b.start_at, &b.end_at).unwrap_or(0))
            .max()
            .unwrap_or(0),
        timeline,
        insight: format!("{day_label}安排 {count} 项任务，完成 {completed} 项。"),
    })
}

pub fn get_app_preferences(conn: &Connection) -> Result<AppPreferences, AppError> {
    let mut stmt = conn.prepare("SELECT key, value FROM preferences")?;
    let mut duration = 60_i64;
    let mut kind = "focus".to_string();
    let mut llm_provider = "openai".to_string();
    let mut has_provider_key = false;
    let mut llm_enabled = true;
    let mut llm_base_url = "http://localhost:11434/v1".to_string();
    let mut llm_api_key_configured = None;
    let mut llm_model = "qwen3.5:0.8b".to_string();
    for row in stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })? {
        let (key, value) = row?;
        match key.as_str() {
            "default_duration_minutes" => duration = value.parse::<i64>().unwrap_or(60),
            "default_time_block_kind" => kind = value,
            "agent_llm_provider" => {
                llm_provider = value;
                has_provider_key = true;
            }
            "agent_llm_enabled" => llm_enabled = value == "true",
            "agent_llm_base_url" => llm_base_url = value,
            // The legacy plaintext value is deliberately ignored. It is never
            // returned to Agent execution or inspected while loading settings.
            "agent_api_key_status" => {
                llm_api_key_configured = match value.as_str() {
                    "true" => Some(true),
                    "false" => Some(false),
                    _ => None,
                };
            }
            "agent_llm_model" => llm_model = value,
            _ => {}
        }
    }
    if duration < SNAP_MINUTES || duration > 12 * 60 || duration % SNAP_MINUTES != 0 {
        duration = 60;
    }
    if validate_block_kind(&kind).is_err() {
        kind = "focus".into();
    }
    if !matches!(
        llm_provider.as_str(),
        "openai" | "anthropic" | "ollama" | "claude-code" | "codex"
    ) {
        llm_provider = "openai".into();
    }
    // Legacy configuration predates the provider field: a local base URL was
    // always Ollama, so map it to the Ollama provider instead of the default.
    if !has_provider_key
        && (llm_base_url.contains("localhost") || llm_base_url.contains("127.0.0.1"))
    {
        llm_provider = "ollama".into();
    }
    Ok(AppPreferences {
        default_duration_minutes: duration,
        default_time_block_kind: kind,
        agent_llm_provider: llm_provider,
        agent_llm_enabled: llm_enabled,
        agent_llm_base_url: llm_base_url,
        agent_llm_api_key: String::new(),
        agent_llm_api_key_configured: llm_api_key_configured,
        agent_llm_model: llm_model,
    })
}

pub fn get_pref(conn: &Connection, key: &str) -> Result<Option<String>, AppError> {
    let mut stmt = conn.prepare("SELECT value FROM preferences WHERE key = ?1")?;
    let mut rows = stmt.query_map([key], |row| row.get::<_, String>(0))?;
    match rows.next() {
        Some(Ok(value)) => Ok(Some(value)),
        Some(Err(err)) => Err(err.into()),
        None => Ok(None),
    }
}

pub fn set_pref(conn: &Connection, key: &str, value: &str) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO preferences (key,value,updated_at) VALUES (?1,?2,?3)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        params![key, value, now()],
    )?;
    Ok(())
}

pub fn update_app_preferences(
    conn: &Connection,
    preferences: AppPreferences,
) -> Result<AppPreferences, AppError> {
    if preferences.default_duration_minutes < SNAP_MINUTES
        || preferences.default_duration_minutes > 12 * 60
        || preferences.default_duration_minutes % SNAP_MINUTES != 0
    {
        return Err(AppError::validation(
            "default duration must be 5 to 720 minutes in five-minute increments",
        ));
    }
    validate_block_kind(&preferences.default_time_block_kind)?;
    if !matches!(
        preferences.agent_llm_provider.as_str(),
        "openai" | "anthropic" | "ollama" | "claude-code" | "codex"
    ) {
        return Err(AppError::validation(
            "Agent provider must be openai, anthropic, ollama, claude-code, or codex",
        ));
    }
    let is_anthropic = preferences.agent_llm_provider == "anthropic";
    let is_claude_code = preferences.agent_llm_provider == "claude-code";
    let is_codex = preferences.agent_llm_provider == "codex";
    let is_local_agent = is_claude_code || is_codex;
    if !is_anthropic && !is_local_agent && preferences.agent_llm_base_url.trim().is_empty() {
        return Err(AppError::validation("Agent base URL cannot be empty"));
    }
    if !is_local_agent && preferences.agent_llm_model.trim().is_empty() {
        return Err(AppError::validation("Agent model cannot be empty"));
    }
    let ts = now();
    let tx = crate::unit_of_work::begin(conn)?;
    tx.execute(
        "INSERT INTO preferences (key,value,updated_at) VALUES ('default_duration_minutes',?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        params![preferences.default_duration_minutes.to_string(), ts],
    )?;
    tx.execute(
        "INSERT INTO preferences (key,value,updated_at) VALUES ('default_time_block_kind',?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        params![preferences.default_time_block_kind, ts],
    )?;
    for (key, value) in [
        ("agent_llm_provider", preferences.agent_llm_provider),
        (
            "agent_llm_enabled",
            preferences.agent_llm_enabled.to_string(),
        ),
        ("agent_llm_base_url", preferences.agent_llm_base_url),
        ("agent_llm_model", preferences.agent_llm_model),
    ] {
        tx.execute(
            "INSERT INTO preferences (key,value,updated_at) VALUES (?1,?2,?3)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            params![key, value, ts],
        )?;
    }
    tx.commit()?;
    get_app_preferences(conn)
}

pub fn find_free_slots(
    conn: &Connection,
    date: NaiveDate,
    window_start: Option<&str>,
    window_end: Option<&str>,
) -> Result<Vec<FreeSlot>, AppError> {
    let day_start = timeutil::day_start(date);
    let day_end = timeutil::day_end(date);
    let (window_start, window_end) = match (window_start, window_end) {
        (Some(s), Some(e)) => {
            let ws = timeutil::parse_local(s)?;
            let we = timeutil::parse_local(e)?;
            if we <= ws {
                return Err(AppError::validation("window end must be after start"));
            }
            (ws.max(day_start), we.min(day_end))
        }
        (None, None) => (day_start, day_end),
        _ => return Err(AppError::validation("provide both window start and end")),
    };

    let mut occupied: Vec<(NaiveDateTime, NaiveDateTime)> = Vec::new();
    for block in get_time_blocks_for_day(conn, date)? {
        occupied.push((
            timeutil::parse_local(&block.start_at)?,
            timeutil::parse_local(&block.end_at)?,
        ));
    }
    occupied.sort_by_key(|r| r.0);

    let mut slots = Vec::new();
    let mut cursor = window_start;
    for (start, end) in occupied {
        if end <= cursor || start >= window_end {
            continue;
        }
        if start > cursor {
            let slot_start = cursor.max(window_start);
            let slot_end = start.min(window_end);
            if slot_end > slot_start {
                slots.push(FreeSlot {
                    start_at: timeutil::format_local(slot_start),
                    end_at: timeutil::format_local(slot_end),
                    duration_minutes: (slot_end - slot_start).num_minutes(),
                });
            }
        }
        cursor = cursor.max(end);
    }
    if cursor < window_end {
        slots.push(FreeSlot {
            start_at: timeutil::format_local(cursor),
            end_at: timeutil::format_local(window_end),
            duration_minutes: (window_end - cursor).num_minutes(),
        });
    }
    Ok(slots)
}

pub fn completed_tasks(conn: &Connection) -> Result<Vec<CompletedTask>, AppError> {
    let mut q=conn.prepare("SELECT id,task_id,occurrence_date,completed_at FROM task_instances WHERE state='completed' ORDER BY completed_at DESC,id DESC")?;
    let rows = q
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut result = Vec::new();
    for (instance_id, task_id, date, completed_at) in rows {
        if let Some(mut task) = get_task(conn, &task_id)? {
            task.status = TaskStatus::Completed;
            task.completed_at = Some(completed_at.clone());
            let fragment_id = task_core::fragments(conn, &instance_id)?
                .first()
                .map(|f| f.id.clone());
            result.push(CompletedTask {
                instance_id,
                task,
                date,
                completed_at,
                fragment_id,
            });
        }
    }
    Ok(result)
}
