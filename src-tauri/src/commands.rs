use crate::{
    db::Database,
    error::AppError,
    models::{
        AgentIntent, AgentProgressEvent, AgentRequestResult, AgentToolCall, AgentToolResponse,
        AppPreferences, BackupDataSummary, BackupPreview, DailySummary, FreeSlot, IcloudStatus,
        ScheduleRule, ScheduledTaskResult, Tag, Task, TaskStatus, TimeBlock, TimeBlockStatus,
    },
    repository::{
        self, InsertTimeBlockInput, RecurringScheduleInput, ScheduleRuleInput, ScheduledTaskInput,
        TaskInput, TaskUpdate, TimeBlockUpdate,
    },
    timeutil,
};
use base64::Engine;
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use std::{
    env,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    thread,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskDto {
    #[serde(default)]
    pub tags: Vec<String>,
    pub title: String,
    #[serde(default)]
    pub markdown_content: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub priority: i64,
    #[serde(default = "default_visibility")]
    pub visibility: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub project_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTaskDto {
    pub title: Option<String>,
    pub markdown_content: Option<String>,
    pub status: Option<String>,
    pub priority: Option<i64>,
    pub visibility: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTimeBlockDto {
    pub task_id: String,
    pub start_at: String,
    pub end_at: String,
    #[serde(default = "default_kind")]
    pub kind: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateScheduledTaskDto {
    #[serde(default)]
    pub tags: Vec<String>,
    pub title: String,
    #[serde(default)]
    pub markdown_content: String,
    #[serde(default = "default_scheduled_status")]
    pub status: String,
    #[serde(default)]
    pub priority: i64,
    #[serde(default = "default_visibility")]
    pub visibility: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub project_name: Option<String>,
    pub start_at: String,
    pub end_at: String,
    #[serde(default = "default_kind")]
    pub kind: String,
    pub recurrence: Option<RecurringScheduleDto>,
    pub insert_into_block_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringScheduleDto {
    #[serde(default = "default_rule_enabled")]
    pub enabled: bool,
    pub weekdays: i64,
    pub start_time: String,
    pub end_time: String,
    pub start_date: String,
    pub end_date: Option<String>,
    #[serde(default = "default_rule_mode")]
    pub mode: String,
    #[serde(default = "default_rule_cadence")]
    pub cadence: String,
    #[serde(default = "default_rule_interval")]
    pub interval: i64,
    pub max_occurrences: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAppPreferencesDto {
    pub default_duration_minutes: i64,
    pub default_time_block_kind: String,
    pub agent_llm_provider: String,
    pub agent_llm_enabled: bool,
    pub agent_llm_base_url: String,
    pub agent_llm_model: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTimeBlockDto {
    pub kind: Option<String>,
    pub status: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetTaskTagsDto {
    pub task_id: String,
    pub tags: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetTaskProjectDto {
    pub task_id: String,
    pub project_id: Option<String>,
    #[serde(default)]
    pub project_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareAgentScheduleDto {
    pub changes: Vec<crate::agent_operations::ScheduleChange>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRuleDto {
    pub task_id: String,
    #[serde(default = "default_rule_enabled")]
    pub enabled: bool,
    pub weekdays: i64,
    pub start_time: String,
    pub end_time: String,
    pub start_date: String,
    pub end_date: Option<String>,
    #[serde(default = "default_rule_mode")]
    pub mode: String,
    #[serde(default = "default_rule_cadence")]
    pub cadence: String,
    #[serde(default = "default_rule_interval")]
    pub interval: i64,
    pub max_occurrences: Option<i64>,
    pub from_date: Option<String>,
}

fn default_status() -> String {
    "pending".into()
}
fn default_scheduled_status() -> String {
    "pending".into()
}
fn default_visibility() -> String {
    "private".into()
}
fn default_kind() -> String {
    "focus".into()
}
fn default_rule_mode() -> String {
    "fixed_slot".into()
}
fn default_rule_cadence() -> String {
    "weekly".into()
}
fn default_rule_interval() -> i64 {
    1
}
fn default_rule_enabled() -> bool {
    true
}

fn parse_status(value: String) -> Result<TaskStatus, AppError> {
    TaskStatus::from_str(&value).map_err(AppError::validation)
}

fn parse_block_status(value: Option<String>) -> Result<Option<TimeBlockStatus>, AppError> {
    value
        .map(|v| TimeBlockStatus::from_str(&v).map_err(AppError::validation))
        .transpose()
}

#[tauri::command]
pub fn list_tasks(db: State<'_, Database>, status: Option<String>) -> Result<Vec<Task>, AppError> {
    let status = status.map(parse_status).transpose()?;
    let conn = db.conn()?;
    repository::list_tasks(&conn, status)
}

#[tauri::command]
pub async fn search_schedule(
    app: tauri::AppHandle,
    keyword: String,
    offset: u32,
) -> Result<Vec<repository::ScheduleSearchResult>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Database>();
        let conn = db.conn()?;
        repository::search_schedule(&conn, &keyword, offset)
    })
    .await
    .map_err(|error| AppError::validation(format!("搜索日程失败: {error}")))?
}

#[tauri::command]
pub fn list_planned_tasks(db: State<'_, Database>, date: String) -> Result<Vec<String>, AppError> {
    let mut conn = db.conn()?;
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    repository::list_task_planned_days(&mut conn, &today, &date)
}

#[tauri::command]
pub fn set_planned_task(
    db: State<'_, Database>,
    task_id: String,
    date: Option<String>,
    expected_date: Option<String>,
) -> Result<(), AppError> {
    let mut conn = db.conn()?;
    if date.is_none() {
        if let Some(expected) = expected_date {
            return repository::remove_task_planned_day_if_matches(&mut conn, &task_id, &expected);
        }
    }
    repository::set_task_planned_day(&mut conn, &task_id, date.as_deref())
}

#[tauri::command]
pub fn get_task(db: State<'_, Database>, id: String) -> Result<Option<Task>, AppError> {
    let conn = db.conn()?;
    repository::get_task(&conn, &id)
}

#[tauri::command]
pub fn create_task(db: State<'_, Database>, input: CreateTaskDto) -> Result<Task, AppError> {
    let mut conn = db.conn()?;
    repository::create_task(
        &mut conn,
        TaskInput {
            tags: input.tags,
            title: input.title,
            markdown_content: input.markdown_content,
            status: parse_status(input.status)?,
            priority: input.priority,
            visibility: input.visibility,
            project_id: input.project_id,
            project_name: input.project_name,
        },
    )
}

#[tauri::command]
pub fn update_task(
    db: State<'_, Database>,
    id: String,
    input: UpdateTaskDto,
) -> Result<Task, AppError> {
    let mut conn = db.conn()?;
    repository::update_task(
        &mut conn,
        &id,
        TaskUpdate {
            title: input.title,
            markdown_content: input.markdown_content,
            status: input.status.map(parse_status).transpose()?,
            priority: input.priority,
            visibility: input.visibility,
        },
    )
}

#[tauri::command]
pub fn set_task_completed(
    db: State<'_, Database>,
    id: String,
    completed: bool,
) -> Result<Task, AppError> {
    let mut conn = db.conn()?;
    repository::set_task_completed(&mut conn, &id, completed)
}

#[tauri::command]
pub fn list_time_blocks(db: State<'_, Database>) -> Result<Vec<TimeBlock>, AppError> {
    let conn = db.conn()?;
    repository::list_time_blocks(&conn)
}

#[tauri::command]
pub fn get_time_blocks_for_day(
    db: State<'_, Database>,
    date: String,
) -> Result<Vec<TimeBlock>, AppError> {
    let conn = db.conn()?;
    repository::get_time_blocks_for_day(&conn, timeutil::parse_date(&date)?)
}

#[tauri::command]
pub fn get_time_blocks_for_range(
    db: State<'_, Database>,
    start_date: String,
    end_date: String,
) -> Result<Vec<TimeBlock>, AppError> {
    let conn = db.conn()?;
    repository::get_time_blocks_for_range(
        &conn,
        timeutil::parse_date(&start_date)?,
        timeutil::parse_date(&end_date)?,
    )
}

#[tauri::command]
pub fn create_time_block(
    db: State<'_, Database>,
    input: CreateTimeBlockDto,
) -> Result<TimeBlock, AppError> {
    let mut conn = db.conn()?;
    legacy_create_time_block(&mut conn, input)
}

fn legacy_create_time_block(
    conn: &mut Connection,
    input: CreateTimeBlockDto,
) -> Result<TimeBlock, AppError> {
    let mut created = crate::agent_operations::apply_user_creation(
        conn,
        crate::agent_operations::UserScheduleAction::Create {
            task_id: input.task_id,
            start_at: input.start_at,
            end_at: input.end_at,
            kind: input.kind,
        },
    )?;
    created
        .pop()
        .ok_or_else(|| AppError::not_found("created time block"))
}

#[tauri::command]
pub fn create_scheduled_task(
    db: State<'_, Database>,
    input: CreateScheduledTaskDto,
) -> Result<ScheduledTaskResult, AppError> {
    let mut conn = db.conn()?;
    repository::create_scheduled_task(
        &mut conn,
        ScheduledTaskInput {
            task: TaskInput {
                tags: input.tags,
                title: input.title,
                markdown_content: input.markdown_content,
                status: parse_status(input.status)?,
                priority: input.priority,
                visibility: input.visibility,
                project_id: input.project_id,
                project_name: input.project_name,
            },
            start_at: input.start_at,
            end_at: input.end_at,
            kind: input.kind,
            recurrence: input.recurrence.map(|rule| RecurringScheduleInput {
                enabled: rule.enabled,
                weekdays: rule.weekdays,
                start_time: rule.start_time,
                end_time: rule.end_time,
                start_date: rule.start_date,
                end_date: rule.end_date,
                mode: rule.mode,
                cadence: rule.cadence,
                interval: rule.interval,
                max_occurrences: rule.max_occurrences,
            }),
            insert_into_block_id: input.insert_into_block_id,
        },
    )
}

#[tauri::command]
pub fn reorder_inbox_tasks(db: State<'_, Database>, task_ids: Vec<String>) -> Result<(), AppError> {
    let mut conn = db.conn()?;
    repository::reorder_inbox_tasks(&mut conn, &task_ids)
}

#[tauri::command]
pub fn get_app_preferences(db: State<'_, Database>) -> Result<AppPreferences, AppError> {
    let conn = db.conn()?;
    repository::get_app_preferences(&conn)
}

#[tauri::command]
pub fn update_app_preferences(
    db: State<'_, Database>,
    input: UpdateAppPreferencesDto,
) -> Result<AppPreferences, AppError> {
    let mut conn = db.conn()?;
    repository::update_app_preferences(
        &mut conn,
        AppPreferences {
            default_duration_minutes: input.default_duration_minutes,
            default_time_block_kind: input.default_time_block_kind,
            agent_llm_provider: input.agent_llm_provider,
            agent_llm_enabled: input.agent_llm_enabled,
            agent_llm_base_url: input.agent_llm_base_url,
            agent_llm_api_key_configured: None,
            agent_llm_api_key: String::new(),
            agent_llm_model: input.agent_llm_model,
        },
    )
}

/// Reads the device-local Dock visibility choice. The Dock icon is shown by
/// default; the user can hide it from the settings page.
#[tauri::command]
pub fn get_dock_icon_hidden(db: State<'_, Database>) -> Result<bool, AppError> {
    let conn = db.conn()?;
    dock_icon_hidden(&conn)
}

/// Persists the Dock visibility choice and applies it to the running app so
/// the change takes effect without a restart.
#[tauri::command]
pub fn set_dock_icon_hidden(
    app: tauri::AppHandle,
    db: State<'_, Database>,
    hidden: bool,
) -> Result<bool, AppError> {
    {
        let conn = db.conn()?;
        repository::set_pref(
            &conn,
            repository::PREF_DOCK_ICON_HIDDEN,
            if hidden { "true" } else { "false" },
        )?;
    }
    #[cfg(target_os = "macos")]
    crate::tray::apply_dock_icon_visibility(&app, hidden).map_err(AppError::validation)?;
    Ok(hidden)
}

fn dock_icon_hidden(conn: &Connection) -> Result<bool, AppError> {
    Ok(
        repository::get_pref(conn, repository::PREF_DOCK_ICON_HIDDEN)?
            .map(|value| value == "true")
            .unwrap_or(false),
    )
}

fn load_api_key_for_remote_action(preferences: &mut AppPreferences) -> Result<(), AppError> {
    load_api_key_for_remote_action_with(preferences, crate::secrets::load_api_key)
}

fn load_api_key_for_remote_action_with(
    preferences: &mut AppPreferences,
    load: impl FnOnce() -> Result<Option<String>, AppError>,
) -> Result<(), AppError> {
    if matches!(
        preferences.agent_llm_provider.as_str(),
        "openai" | "anthropic"
    ) {
        let key = load()?;
        preferences.agent_llm_api_key_configured = Some(key.is_some());
        preferences.agent_llm_api_key = key.ok_or_else(|| {
            AppError::validation(
                "尚未配置 API Key。请先在设置中输入并保存，再测试连接或发送远程请求。",
            )
        })?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_agent_api_key(db: State<'_, Database>, api_key: String) -> Result<(), AppError> {
    if api_key.is_empty() {
        return Err(AppError::validation(
            "API Key 不能为空；如需删除请使用清除操作",
        ));
    }
    crate::secrets::store_api_key(&api_key)?;
    let conn = db.conn()?;
    repository::set_pref(&conn, "agent_api_key_status", "true")?;
    conn.execute("DELETE FROM preferences WHERE key='agent_llm_api_key'", [])?;
    Ok(())
}

#[tauri::command]
pub fn clear_agent_api_key(db: State<'_, Database>) -> Result<(), AppError> {
    crate::secrets::clear_api_key()?;
    let conn = db.conn()?;
    repository::set_pref(&conn, "agent_api_key_status", "false")?;
    conn.execute("DELETE FROM preferences WHERE key='agent_llm_api_key'", [])?;
    Ok(())
}

#[tauri::command]
pub fn update_time_block(
    db: State<'_, Database>,
    id: String,
    input: UpdateTimeBlockDto,
) -> Result<TimeBlock, AppError> {
    let mut conn = db.conn()?;
    repository::update_time_block(
        &mut conn,
        &id,
        TimeBlockUpdate {
            kind: input.kind,
            status: parse_block_status(input.status)?,
        },
    )
}

#[tauri::command]
pub fn move_time_block(
    db: State<'_, Database>,
    id: String,
    new_start: String,
    new_end: String,
) -> Result<TimeBlock, AppError> {
    let mut conn = db.conn()?;
    repository::move_time_block(&mut conn, &id, &new_start, &new_end)
}

#[tauri::command]
pub fn resize_time_block(
    db: State<'_, Database>,
    id: String,
    new_end: String,
) -> Result<TimeBlock, AppError> {
    let mut conn = db.conn()?;
    repository::resize_time_block(&mut conn, &id, &new_end)
}

#[tauri::command]
pub fn delete_time_block(db: State<'_, Database>, id: String) -> Result<(), AppError> {
    let mut conn = db.conn()?;
    repository::delete_time_block(&mut conn, &id)
}

#[tauri::command]
pub fn insert_time_block(
    db: State<'_, Database>,
    target_block_id: String,
    inserted_block_id: String,
    inserted_start_at: String,
    inserted_end_at: String,
) -> Result<TimeBlock, AppError> {
    let mut conn = db.conn()?;
    repository::insert_time_block(
        &mut conn,
        InsertTimeBlockInput {
            target_block_id,
            inserted_block_id,
            inserted_start_at,
            inserted_end_at,
        },
    )
}

#[tauri::command]
pub fn merge_split_group(db: State<'_, Database>, group_id: String) -> Result<TimeBlock, AppError> {
    let mut conn = db.conn()?;
    repository::merge_split_group(&mut conn, &group_id)
}

#[tauri::command]
pub fn list_tags(db: State<'_, Database>) -> Result<Vec<Tag>, AppError> {
    let conn = db.conn()?;
    repository::list_tags(&conn)
}

#[tauri::command]
pub fn set_task_tags(db: State<'_, Database>, input: SetTaskTagsDto) -> Result<(), AppError> {
    let mut conn = db.conn()?;
    repository::set_task_tags(&mut conn, &input.task_id, &input.tags)
}

#[tauri::command]
pub fn list_projects(db: State<'_, Database>) -> Result<Vec<crate::models::Project>, AppError> {
    let conn = db.conn()?;
    repository::list_projects(&conn)
}

#[tauri::command]
pub fn set_task_project(
    db: State<'_, Database>,
    input: SetTaskProjectDto,
) -> Result<Task, AppError> {
    let conn = db.conn()?;
    repository::set_task_project(
        &conn,
        &input.task_id,
        input.project_id.as_deref(),
        input.project_name.as_deref(),
    )
}

#[tauri::command]
pub fn list_tasks_by_day(db: State<'_, Database>, date: String) -> Result<Vec<Task>, AppError> {
    let conn = db.conn()?;
    repository::list_tasks_by_day(&conn, timeutil::parse_date(&date)?)
}

/// Builds the daily summary off the main thread.
///
/// The summary aggregates every time block of the day plus execution
/// segments. Running it inline would block the UI thread while the SQLite
/// connection mutex is held, so the blocking work moves to the blocking
/// pool. The command name, arguments and return shape are unchanged.
#[tauri::command]
pub async fn get_daily_summary(
    app: tauri::AppHandle,
    date: String,
) -> Result<DailySummary, AppError> {
    let parsed = timeutil::parse_date(&date)?;
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Database>();
        let conn = db.conn()?;
        repository::build_daily_summary(&conn, parsed)
    })
    .await
    .map_err(|error| AppError::validation(format!("生成每日摘要失败: {error}")))?
}

/// Reports the observable state of the in-app background scheduling scan.
///
/// Settings shows this so a user whose auto-schedule candidates stopped
/// appearing can tell whether the scan is failing or simply has not run.

#[tauri::command]
pub fn get_database_path(db: State<'_, Database>) -> Result<String, AppError> {
    Ok(db.path().to_string_lossy().to_string())
}

/// Creates a WAL-safe backup snapshot off the main thread.
///
/// `VACUUM INTO` rewrites the whole database. Running it inline would freeze
/// the UI while the SQLite connection mutex is held, so the blocking work
/// moves to the blocking pool. The command name, arguments and return shape
/// are unchanged.
#[tauri::command]
pub async fn backup_database(app: tauri::AppHandle) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Database>();
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S-%3f").to_string();
        let dst = db
            .path()
            .with_file_name(format!("timeweave-backup-{stamp}.db"));
        let path = dst.to_string_lossy().to_string();
        // Copying only the main file can omit committed rows that still live in
        // the WAL. SQLite creates a transactionally consistent standalone copy.
        let conn = db.conn()?;
        conn.execute("VACUUM INTO ?1", [&path])?;
        let snapshot = Connection::open(&path)?;
        scrub_backup_snapshot(&snapshot)?;
        drop(snapshot);
        Ok(dst.to_string_lossy().to_string())
    })
    .await
    .map_err(|error| AppError::validation(format!("创建本地备份失败: {error}")))?
}

fn scrub_backup_snapshot(snapshot: &Connection) -> Result<(), AppError> {
    snapshot.execute("DELETE FROM preferences WHERE key='agent_llm_api_key'", [])?;
    snapshot.execute(
        "DELETE FROM preferences WHERE key='agent_api_key_status'",
        [],
    )?;
    snapshot.execute("DELETE FROM task_operations", [])?;
    snapshot.execute("DELETE FROM task_proposals", [])?;
    Ok(())
}

#[tauri::command]
pub fn inspect_backup(db: State<'_, Database>, path: String) -> Result<BackupPreview, AppError> {
    let selected = std::path::Path::new(&path);
    if selected.canonicalize()? == db.path().canonicalize()? {
        return Err(AppError::validation(
            "当前正在使用的数据库不是本地备份，请先创建本地备份",
        ));
    }
    inspect_backup_file(selected)
}

#[tauri::command]
pub fn restore_database(
    app: tauri::AppHandle,
    db: State<'_, Database>,
    path: String,
) -> Result<String, AppError> {
    let _sync_guard = db.sync_lock()?;
    let snapshot = std::path::Path::new(&path);
    if snapshot.canonicalize()? == db.path().canonicalize()? {
        return Err(AppError::validation(
            "当前正在使用的数据库不是本地备份，请先创建本地备份",
        ));
    }
    inspect_backup_file(snapshot)?;

    // The Dock icon choice describes this Mac, so a restored backup keeps the
    // current device's value instead of the one stored in the backup.
    let local_dock_icon_hidden = {
        let conn = db.conn()?;
        repository::get_pref(&conn, repository::PREF_DOCK_ICON_HIDDEN)?
    };

    // Never modify the user's selected backup. Prepare a sibling copy with
    // this device's credential and the post-restore iCloud state before the
    // atomic database replacement begins.
    let prepared = db
        .path()
        .with_extension(format!("restore-{}.db", uuid::Uuid::new_v4()));
    prepare_restore_snapshot(snapshot, &prepared, local_dock_icon_hidden.as_deref())?;

    let result = db.replace_database(&prepared);
    let _ = std::fs::remove_file(&prepared);
    let backup_path = result?;
    let _ = app.emit(crate::sync::ICLOUD_IMPORTED_EVENT, ());
    Ok(backup_path.to_string_lossy().to_string())
}

fn prepare_restore_snapshot(
    snapshot: &std::path::Path,
    prepared: &std::path::Path,
    local_dock_icon_hidden: Option<&str>,
) -> Result<(), AppError> {
    let source = Connection::open_with_flags(snapshot, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    crate::task_core::validate_format(&source)?;
    if let Err(error) = source.execute("VACUUM INTO ?1", [prepared.to_string_lossy().as_ref()]) {
        let _ = std::fs::remove_file(prepared);
        return Err(error.into());
    }
    drop(source);
    let result = (|| -> Result<(), AppError> {
        let mut incoming = Connection::open(prepared)?;
        crate::task_core::migrate_v1_to_v2(&incoming)?;
        crate::task_core::validate_format(&incoming)?;
        let tx = incoming.transaction()?;
        tx.execute("DELETE FROM task_operations", [])?;
        tx.execute("DELETE FROM task_proposals", [])?;
        tx.execute(
            "DELETE FROM preferences WHERE key = 'agent_llm_api_key'",
            [],
        )?;
        tx.execute(
            "DELETE FROM preferences WHERE key = 'agent_api_key_status'",
            [],
        )?;
        tx.execute("DELETE FROM preferences WHERE key = 'dock_icon_hidden'", [])?;
        if let Some(value) = local_dock_icon_hidden {
            repository::set_pref(&tx, repository::PREF_DOCK_ICON_HIDDEN, value)?;
        }
        repository::set_pref(&tx, "icloud_enabled", "false")?;
        tx.commit()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(prepared);
    }
    result
}

#[tauri::command]
pub fn get_icloud_status(db: State<'_, Database>) -> Result<IcloudStatus, AppError> {
    crate::sync::status(&db)
}

#[tauri::command]
pub fn set_icloud_enabled(
    db: State<'_, Database>,
    enabled: bool,
) -> Result<IcloudStatus, AppError> {
    let conn = db.conn()?;
    repository::set_pref(&conn, "icloud_enabled", &enabled.to_string())?;
    drop(conn);
    crate::sync::status(&db)
}

/// Runs one iCloud sync cycle off the main thread.
///
/// A sync cycle fingerprints every table that drives a snapshot push, so it
/// can hold the SQLite connection for a noticeable amount of time. The
/// command name, arguments and return shape are unchanged.
#[tauri::command]
pub async fn sync_now(app: tauri::AppHandle) -> Result<IcloudStatus, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Database>();
        if let Err(error) = crate::sync::tick(&db, Some(&app)) {
            if let Ok(conn) = db.conn() {
                let _ = repository::set_pref(&conn, "icloud_last_error", &error.to_string());
            }
        }
        crate::sync::status(&db)
    })
    .await
    .map_err(|error| AppError::validation(format!("同步失败: {error}")))?
}

#[tauri::command]
pub fn save_png_file(path: String, base64_data: String) -> Result<(), AppError> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data)
        .map_err(|e| AppError::validation(format!("invalid png payload: {e}")))?;
    let target = validate_png_target(&path)?;
    std::fs::write(target, bytes)?;
    Ok(())
}

#[tauri::command]
pub fn save_markdown_file(path: String, content: String) -> Result<(), AppError> {
    let target = validate_markdown_target(&path)?;
    std::fs::write(target, content)?;
    Ok(())
}

fn validate_markdown_target(path: &str) -> Result<PathBuf, AppError> {
    let target = PathBuf::from(path);
    if target.as_os_str().is_empty() {
        return Err(AppError::validation("导出路径不能为空"));
    }
    let extension = target
        .extension()
        .map(|value| value.to_string_lossy().to_ascii_lowercase());
    if extension.as_deref() != Some("md") {
        return Err(AppError::validation("只能导出 Markdown 文件"));
    }
    let parent = target
        .parent()
        .filter(|parent| parent.is_dir())
        .ok_or_else(|| AppError::validation("导出目录不存在"))?;
    if std::fs::metadata(parent)?.permissions().readonly() {
        return Err(AppError::validation("导出目录不可写"));
    }
    Ok(target)
}

/// Checks that a PNG export target is a plain file in a writable directory.
///
/// The path normally comes from the native save dialog, but the command is
/// still reachable from the WebView, so it does not trust the input blindly:
///
/// - the extension has to be `.png`, so the command cannot be repurposed into
///   an arbitrary file writer;
/// - the parent directory has to exist and be writable, so a typo fails with
///   a clear message instead of a raw IO error;
fn validate_png_target(path: &str) -> Result<PathBuf, AppError> {
    let target = PathBuf::from(path);
    if target.as_os_str().is_empty() {
        return Err(AppError::validation("导出路径不能为空"));
    }
    let extension = target
        .extension()
        .map(|value| value.to_string_lossy().to_ascii_lowercase());
    if extension.as_deref() != Some("png") {
        return Err(AppError::validation("只能导出 PNG 文件"));
    }
    let parent = target.parent().filter(|path| !path.as_os_str().is_empty());
    let parent = parent.ok_or_else(|| AppError::validation("导出路径缺少目录"))?;
    if !parent.is_dir() {
        return Err(AppError::validation("导出目录不存在"));
    }
    if target.is_dir() {
        return Err(AppError::validation("导出路径是一个目录"));
    }
    Ok(target)
}

#[tauri::command]
pub fn find_free_slots(
    db: State<'_, Database>,
    date: String,
    window_start: Option<String>,
    window_end: Option<String>,
) -> Result<Vec<FreeSlot>, AppError> {
    let conn = db.conn()?;
    repository::find_free_slots(
        &conn,
        timeutil::parse_date(&date)?,
        window_start.as_deref(),
        window_end.as_deref(),
    )
}

#[tauri::command]
pub fn parse_agent_intent(text: String) -> Result<AgentIntent, AppError> {
    if text.trim().is_empty() {
        return Err(AppError::validation("请输入安排指令"));
    }
    Ok(crate::agent::parse_agent_intent(
        &text,
        timeutil::today_local(),
    ))
}

#[tauri::command]
pub async fn parse_agent_request(
    db: State<'_, Database>,
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
    runs: State<'_, crate::agent_runs::AgentRunRegistry>,
    text: String,
    session_id: Option<String>,
    request_id: String,
    on_progress: tauri::ipc::Channel<AgentProgressEvent>,
) -> Result<AgentRequestResult, AppError> {
    if text.trim().is_empty() {
        return Err(AppError::validation("请输入安排指令"));
    }
    let mut cancelled = runs.start(&request_id)?;
    let started = std::time::Instant::now();
    let mut first_text = None;
    let mut progress = |event: AgentProgressEvent| {
        if matches!(&event, AgentProgressEvent::TextDelta { text } if !text.is_empty()) {
            first_text.get_or_insert_with(|| started.elapsed().as_millis());
        }
        let _ = on_progress.send(event);
    };
    let request = async {
        let authorized_task_ids = match session_id.as_deref() {
            Some(session_id) => sessions.list_task_content_access(session_id)?,
            None => Vec::new(),
        };
        let history = match session_id.as_deref() {
            Some(session_id) => sessions.list_recent_messages(session_id)?,
            None => Vec::new(),
        };
        let (preferences, tasks, today) = {
            let conn = db.conn()?;
            let mut preferences = repository::get_app_preferences(&conn)?;
            load_api_key_for_remote_action(&mut preferences)?;
            let tasks = repository::list_tasks(&conn, None)?;
            (preferences, tasks, timeutil::today_local())
        };
        let mut result =
            if preferences.agent_llm_enabled && preferences.agent_llm_provider == "claude-code" {
                let claude = find_agent_executable("claude")
                    .ok_or_else(|| AppError::validation("未检测到 Claude Code 命令行"))?;
                let app_executable = env::current_exe()
                    .map_err(|_| AppError::validation("无法定位 TimeWeave MCP 工具进程"))?;
                crate::agent_cli::parse_request(
                    &claude,
                    &app_executable,
                    db.path(),
                    &request_id,
                    &text,
                    today,
                    &tasks,
                    &authorized_task_ids,
                    &history,
                    &mut progress,
                )
                .await?
            } else if preferences.agent_llm_enabled && preferences.agent_llm_provider == "codex" {
                let codex = find_agent_executable("codex")
                    .ok_or_else(|| AppError::validation("未检测到 Codex 命令行"))?;
                let app_executable = env::current_exe()
                    .map_err(|_| AppError::validation("无法定位 TimeWeave MCP 工具进程"))?;
                crate::agent_codex::parse_request(
                    &codex,
                    &app_executable,
                    db.path(),
                    &request_id,
                    &text,
                    today,
                    &tasks,
                    &authorized_task_ids,
                    &history,
                    &mut progress,
                )
                .await?
            } else {
                crate::agent::parse_with_history_authorized_streaming(
                    &text,
                    today,
                    &tasks,
                    &preferences,
                    &history,
                    &authorized_task_ids,
                    &mut progress,
                )
                .await?
            };
        if let Some(tool_call) = result.tool_call.as_ref() {
            let _ = on_progress.send(AgentProgressEvent::ToolStarted {
                name: tool_call.name.clone(),
            });
            let conn = db.conn()?;
            result.tool_response = Some(dispatch_agent_read_tool(&conn, tool_call)?);
            let _ = on_progress.send(AgentProgressEvent::ToolFinished {
                name: tool_call.name.clone(),
            });
        }
        Ok(result)
    };
    let cancellation = async {
        if !*cancelled.borrow() {
            let _ = cancelled.changed().await;
        }
    };
    let result = tokio::select! {
        biased;
        _ = cancellation => {
            Err(AppError::validation("Agent 请求已取消"))
        },
        result = request => result,
    };
    runs.finish(&request_id);
    crate::agent_cli::log_request_line(
        db.path(),
        &format!(
            "request {request_id} backend_ms={} first_delta_ms={} ok={}",
            started.elapsed().as_millis(),
            first_text.map_or_else(|| "none".to_string(), |ms| ms.to_string()),
            result.is_ok()
        ),
    );
    result
}

pub(crate) fn dispatch_agent_read_tool(
    conn: &Connection,
    call: &AgentToolCall,
) -> Result<AgentToolResponse, AppError> {
    use chrono::NaiveTime;
    use serde::Deserialize;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct QueryArgs {
        date: String,
        keyword: Option<String>,
        status: Option<String>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct FreeArgs {
        date: String,
        duration_minutes: i64,
        window_start: Option<String>,
        window_end: Option<String>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct ProposalArgs {
        summary: String,
        changes: Vec<crate::agent_operations::ScheduleChange>,
    }

    match call.name.as_str() {
        "query_schedule" => {
            let args: QueryArgs = serde_json::from_value(call.arguments.clone())
                .map_err(|e| AppError::validation(format!("Agent 日程查询参数无效: {e}")))?;
            let date = timeutil::parse_date(&args.date)?;
            let mut items = repository::get_time_blocks_for_day(&conn, date)?;
            if let Some(keyword) = args.keyword.filter(|value| !value.trim().is_empty()) {
                let keyword = keyword.trim().to_lowercase();
                items.retain(|block| block.task_title.to_lowercase().contains(&keyword));
            }
            if let Some(status) = args.status {
                items.retain(|block| block.task_status.as_str() == status);
            }
            items.truncate(100);
            Ok(AgentToolResponse {
                kind: "schedule".into(),
                date: Some(args.date),
                summary: None,
                items,
                duration_minutes: None,
                slots: Vec::new(),
            })
        }
        "find_free_slots" => {
            let args: FreeArgs = serde_json::from_value(call.arguments.clone())
                .map_err(|e| AppError::validation(format!("Agent 空闲查询参数无效: {e}")))?;
            if !(5..=1440).contains(&args.duration_minutes) {
                return Err(AppError::validation("查询时长必须在 5 到 1440 分钟之间"));
            }
            let date = timeutil::parse_date(&args.date)?;
            let start = args
                .window_start
                .map(|value| {
                    let time = NaiveTime::parse_from_str(&value, "%H:%M")
                        .map_err(|_| AppError::validation("可用时间窗口必须使用 HH:MM 格式"))?;
                    Ok::<_, AppError>(timeutil::format_local(date.and_time(time)))
                })
                .transpose()?;
            let end = args
                .window_end
                .map(|value| {
                    let time = NaiveTime::parse_from_str(&value, "%H:%M")
                        .map_err(|_| AppError::validation("可用时间窗口必须使用 HH:MM 格式"))?;
                    Ok::<_, AppError>(timeutil::format_local(date.and_time(time)))
                })
                .transpose()?;
            let slots = repository::find_free_slots(&conn, date, start.as_deref(), end.as_deref())?
                .into_iter()
                .filter(|slot| slot.duration_minutes >= args.duration_minutes)
                .take(24)
                .collect();
            Ok(AgentToolResponse {
                kind: "freeSlots".into(),
                date: Some(args.date),
                summary: None,
                items: Vec::new(),
                duration_minutes: Some(args.duration_minutes),
                slots,
            })
        }
        "propose_schedule_changes" => {
            let args: ProposalArgs = serde_json::from_value(call.arguments.clone())
                .map_err(|e| AppError::validation(format!("Agent 方案参数无效: {e}")))?;
            if args.summary.trim().is_empty()
                || args.summary.chars().count() > 500
                || args.changes.is_empty()
                || args.changes.len() > 40
            {
                return Err(AppError::validation(
                    "Agent 方案需要摘要并包含 1 到 40 项变更",
                ));
            }
            // Validate the wire shape here; staging remains a separate UI action.
            Ok(AgentToolResponse {
                kind: "proposal".into(),
                date: None,
                summary: Some(args.summary),
                items: Vec::new(),
                duration_minutes: None,
                slots: Vec::new(),
            })
        }
        _ => Err(AppError::validation("Agent 请求了不支持的日程工具")),
    }
}

#[tauri::command]
pub fn cancel_agent_request(
    runs: State<'_, crate::agent_runs::AgentRunRegistry>,
    request_id: String,
) -> Result<bool, AppError> {
    runs.cancel(&request_id)
}

#[tauri::command]
pub async fn test_agent_connection(db: State<'_, Database>) -> Result<(), AppError> {
    let (preferences, tasks, database_path) = {
        let conn = db.conn()?;
        let mut preferences = repository::get_app_preferences(&conn)?;
        load_api_key_for_remote_action(&mut preferences)?;
        (
            preferences,
            repository::list_tasks(&conn, None)?,
            db.path().clone(),
        )
    };
    let tool_call = if preferences.agent_llm_provider == "claude-code" {
        let claude = find_agent_executable("claude")
            .ok_or_else(|| AppError::validation("未检测到 Claude Code 命令行"))?;
        let app_executable = env::current_exe()
            .map_err(|_| AppError::validation("无法定位 TimeWeave MCP 工具进程"))?;
        let result = crate::agent_cli::parse_request(
            &claude,
            &app_executable,
            &database_path,
            &uuid::Uuid::new_v4().to_string(),
            "请调用 query_schedule 查询今天的日程，用于验证受限日程工具。不要使用其他工具。",
            timeutil::today_local(),
            &tasks,
            &[],
            &[],
            |_| {},
        )
        .await?;
        result
            .tool_call
            .ok_or_else(|| AppError::validation("Claude Code 没有调用日程查询工具"))?
    } else if preferences.agent_llm_provider == "codex" {
        let codex = find_agent_executable("codex")
            .ok_or_else(|| AppError::validation("未检测到 Codex 命令行"))?;
        let app_executable = env::current_exe()
            .map_err(|_| AppError::validation("无法定位 TimeWeave MCP 工具进程"))?;
        crate::agent_codex::parse_request(
            &codex,
            &app_executable,
            &database_path,
            &uuid::Uuid::new_v4().to_string(),
            "请调用 query_schedule 查询今天的日程，用于验证受限日程工具。不要使用其他工具。",
            timeutil::today_local(),
            &tasks,
            &[],
            &[],
            |_| {},
        )
        .await?
        .tool_call
        .ok_or_else(|| AppError::validation("Codex 没有调用日程查询工具"))?
    } else {
        crate::agent::test_schedule_tool_call(&preferences).await?
    };
    let conn = db.conn()?;
    let response = dispatch_agent_read_tool(&conn, &tool_call)?;
    if response.kind != "schedule" {
        return Err(AppError::validation("日程工具返回了意外结果"));
    }
    Ok(())
}

#[tauri::command]
pub async fn get_local_agent_status() -> Result<Vec<crate::models::LocalAgentStatus>, AppError> {
    tokio::task::spawn_blocking(|| vec![probe_local_agent("claude"), probe_local_agent("codex")])
        .await
        .map_err(|error| AppError::validation(format!("读取本机 Agent 状态失败: {error}")))
}

fn probe_local_agent(id: &str) -> crate::models::LocalAgentStatus {
    let executable = find_agent_executable(id);
    let Some(executable) = executable else {
        return crate::models::LocalAgentStatus {
            id: id.to_string(),
            installed: false,
            version: None,
            authenticated: None,
            usable_in_timeweave: false,
        };
    };

    let version =
        run_agent_probe(&executable, &["--version"]).and_then(|output| output_text(&output));
    let authenticated = match id {
        "claude" => run_agent_probe(&executable, &["auth", "status", "--json"])
            .and_then(|output| serde_json::from_slice::<serde_json::Value>(&output.stdout).ok())
            .and_then(|status| status.get("loggedIn").and_then(serde_json::Value::as_bool)),
        "codex" => {
            run_agent_probe(&executable, &["login", "status"]).map(|output| output.status.success())
        }
        _ => None,
    };
    let usable_in_timeweave = match (id, authenticated) {
        ("claude", Some(true)) => run_agent_probe(&executable, &["--help"])
            .map(|output| {
                supports_restricted_claude_adapter(&String::from_utf8_lossy(&output.stdout))
            })
            .unwrap_or(false),
        ("codex", Some(true)) => {
            let help = run_agent_probe(&executable, &["exec", "--help"]);
            let features = run_agent_probe(&executable, &["features", "list"]);
            match (help, features) {
                (Some(help), Some(features)) => supports_restricted_codex_adapter(
                    &String::from_utf8_lossy(&help.stdout),
                    &String::from_utf8_lossy(&features.stdout),
                ),
                _ => false,
            }
        }
        _ => false,
    };

    crate::models::LocalAgentStatus {
        id: id.to_string(),
        installed: true,
        version,
        authenticated,
        usable_in_timeweave,
    }
}

fn supports_restricted_codex_adapter(help: &str, features: &str) -> bool {
    [
        "--ignore-user-config",
        "--strict-config",
        "--disable",
        "--ephemeral",
        "--json",
        "--sandbox",
        "--skip-git-repo-check",
    ]
    .iter()
    .all(|flag| help.contains(flag))
        && crate::agent_codex::parse_disabled_features(features).is_ok()
}

fn supports_restricted_claude_adapter(help: &str) -> bool {
    [
        "--bare",
        "--no-session-persistence",
        "--disable-slash-commands",
        "--strict-mcp-config",
        "--tools",
        "--allowedTools",
        "--json-schema",
        "--input-format",
        "--output-format",
    ]
    .iter()
    .all(|flag| help.contains(flag))
}

pub(crate) fn find_agent_executable(name: &str) -> Option<PathBuf> {
    let mut directories = env::var_os("PATH")
        .map(|path| env::split_paths(&path).collect::<Vec<_>>())
        .unwrap_or_default();
    if let Some(home) = env::var_os("HOME") {
        let home = PathBuf::from(home);
        directories.extend([
            home.join(".local/bin"),
            home.join(".npm-global/bin"),
            home.join(".bun/bin"),
            home.join(".cargo/bin"),
        ]);
    }
    if name == "claude" {
        directories.extend([
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ]);
    } else if name == "codex" {
        directories.extend([
            PathBuf::from("/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS"),
            env::var_os("HOME").map(PathBuf::from).unwrap_or_default()
                .join("Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS"),
        ]);
    }
    directories
        .into_iter()
        .map(|directory| directory.join(name))
        .find(|candidate| is_executable_file(candidate))
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        return metadata.permissions().mode() & 0o111 != 0;
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn run_agent_probe(executable: &Path, args: &[&str]) -> Option<Output> {
    let mut command = Command::new(executable);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env_clear();
    for key in ["HOME", "PATH", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "LANG"] {
        if let Some(value) = env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return child.wait_with_output().ok(),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn output_text(output: &Output) -> Option<String> {
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines()
        .find(|line| !line.trim().is_empty())
        .map(|line| line.chars().take(120).collect())
}

#[tauri::command]
pub fn list_agent_sessions(
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
) -> Result<Vec<crate::agent_sessions::AgentSession>, AppError> {
    sessions.list_sessions()
}

#[tauri::command]
pub fn create_agent_session(
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
    engine: String,
) -> Result<crate::agent_sessions::AgentSession, AppError> {
    sessions.create_session(&engine)
}

#[tauri::command]
pub fn list_agent_messages(
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
    session_id: String,
) -> Result<Vec<crate::agent_sessions::AgentMessage>, AppError> {
    sessions.list_messages(&session_id)
}

#[tauri::command]
pub fn append_agent_message(
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
    session_id: String,
    role: String,
    content: String,
) -> Result<crate::agent_sessions::AgentMessage, AppError> {
    sessions.append_message(&session_id, &role, &content)
}

#[tauri::command]
pub fn delete_agent_session(
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
    session_id: String,
) -> Result<(), AppError> {
    sessions.delete_session(&session_id)
}

#[tauri::command]
pub fn clear_agent_history(
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
) -> Result<(), AppError> {
    sessions.clear_history()
}

#[tauri::command]
pub fn list_agent_task_content_access(
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
    session_id: String,
) -> Result<Vec<String>, AppError> {
    sessions.list_task_content_access(&session_id)
}

#[tauri::command]
pub fn set_agent_task_content_access(
    sessions: State<'_, crate::agent_sessions::AgentSessionStore>,
    session_id: String,
    task_id: String,
    enabled: bool,
) -> Result<(), AppError> {
    sessions.set_task_content_access(&session_id, &task_id, enabled)
}

#[tauri::command]
pub fn prepare_agent_schedule(
    db: State<'_, Database>,
    input: PrepareAgentScheduleDto,
) -> Result<crate::agent_operations::ScheduleProposal, AppError> {
    let mut conn = db.conn()?;
    crate::agent_operations::prepare(&mut conn, input.changes)
}

#[tauri::command]
pub fn apply_agent_schedule(
    db: State<'_, Database>,
    proposal_id: String,
) -> Result<crate::agent_operations::OperationResult, AppError> {
    let mut conn = db.conn()?;
    crate::agent_operations::apply(&mut conn, &proposal_id)
}

#[tauri::command]
pub fn cancel_agent_schedule(db: State<'_, Database>, proposal_id: String) -> Result<(), AppError> {
    let conn = db.conn()?;
    crate::agent_operations::cancel(&conn, &proposal_id)
}

#[tauri::command]
pub fn undo_agent_schedule(
    db: State<'_, Database>,
    operation_id: String,
) -> Result<crate::agent_operations::OperationResult, AppError> {
    let mut conn = db.conn()?;
    crate::agent_operations::undo(&mut conn, &operation_id)
}

#[tauri::command]
pub fn apply_user_schedule_action(
    db: State<'_, Database>,
    input: crate::agent_operations::UserScheduleAction,
) -> Result<crate::agent_operations::OperationResult, AppError> {
    let mut conn = db.conn()?;
    crate::agent_operations::apply_user_action(&mut conn, input)
}

#[tauri::command]
pub fn undo_user_schedule_action(
    db: State<'_, Database>,
    operation_id: String,
) -> Result<crate::agent_operations::OperationResult, AppError> {
    let mut conn = db.conn()?;
    crate::agent_operations::undo_user_action(&mut conn, &operation_id)
}

#[tauri::command]
pub fn list_reversible_agent_schedules(
    db: State<'_, Database>,
) -> Result<Vec<crate::agent_operations::ReversibleOperation>, AppError> {
    let conn = db.conn()?;
    crate::agent_operations::list_reversible(&conn)
}

/// Lists the read-only schedule operation history.
///
/// The history shows Agent proposals and the user's own schedule actions. It
/// never grants an extra undo: `list_reversible_agent_schedules` still holds
/// the operations that may actually be undone.
#[tauri::command]
pub fn list_operation_history(
    db: State<'_, Database>,
) -> Result<Vec<crate::agent_operations::OperationHistoryEntry>, AppError> {
    let conn = db.conn()?;
    crate::agent_operations::list_operation_history(&conn)
}

#[tauri::command]
pub fn list_schedule_rules(
    db: State<'_, Database>,
    task_id: Option<String>,
) -> Result<Vec<ScheduleRule>, AppError> {
    let conn = db.conn()?;
    repository::list_schedule_rules(&conn, task_id.as_deref())
}

#[tauri::command]
pub fn create_schedule_rule(
    db: State<'_, Database>,
    input: ScheduleRuleDto,
    initial_block_id: Option<String>,
) -> Result<ScheduleRule, AppError> {
    let mut conn = db.conn()?;
    repository::create_schedule_rule_with_initial_block(
        &mut conn,
        rule_input(input),
        initial_block_id.as_deref(),
    )
}

#[tauri::command]
pub fn update_schedule_rule(
    db: State<'_, Database>,
    id: String,
    input: ScheduleRuleDto,
) -> Result<ScheduleRule, AppError> {
    let mut conn = db.conn()?;
    let from = input
        .from_date
        .as_deref()
        .map(timeutil::parse_date)
        .transpose()?
        .unwrap_or_else(timeutil::today_local);
    repository::update_schedule_rule_for_date(&mut conn, &id, rule_input(input), from)
}

#[tauri::command]
pub fn delete_schedule_rule(db: State<'_, Database>, id: String) -> Result<(), AppError> {
    let mut conn = db.conn()?;
    repository::delete_schedule_rule(&mut conn, &id)
}

#[tauri::command]
pub fn refresh_schedule_rules(db: State<'_, Database>) -> Result<(), AppError> {
    let mut conn = db.conn()?;
    repository::refresh_schedule_rules(&mut conn)
}

fn rule_input(input: ScheduleRuleDto) -> ScheduleRuleInput {
    ScheduleRuleInput {
        task_id: input.task_id,
        enabled: input.enabled,
        weekdays: input.weekdays,
        start_time: input.start_time,
        end_time: input.end_time,
        start_date: input.start_date,
        end_date: input.end_date,
        mode: input.mode,
        cadence: input.cadence,
        interval: input.interval,
        max_occurrences: input.max_occurrences,
    }
}

fn inspect_backup_file(path: &Path) -> Result<BackupPreview, AppError> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    crate::task_core::validate_format(&conn)?;
    let schema_version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let count = |t: &str| -> Result<i64, AppError> {
        Ok(conn.query_row(&format!("SELECT count(*) FROM {t}"), [], |r| r.get(0))?)
    };
    let project_count = if schema_version >= 2 {
        count("projects")?
    } else {
        0
    };
    Ok(BackupPreview {
        file_name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into(),
        modified_at: std::fs::metadata(path)
            .ok()
            .and_then(|m| m.modified().ok())
            .map(|t| chrono::DateTime::<chrono::Local>::from(t).to_rfc3339()),
        schema_version,
        data_summary: BackupDataSummary {
            task_count: count("task_definitions")?,
            time_block_count: count("time_fragments")?,
            schedule_rule_count: count("repeat_rules")?,
            tag_count: conn.query_row("SELECT count(DISTINCT tag) FROM task_tags", [], |r| {
                r.get(0)
            })?,
            project_count,
        },
    })
}

#[tauri::command]
pub fn list_completed_tasks(
    db: State<'_, Database>,
) -> Result<Vec<crate::models::CompletedTask>, AppError> {
    let conn = db.conn()?;
    repository::completed_tasks(&conn)
}
#[tauri::command]
pub fn restore_task_instance(db: State<'_, Database>, instance_id: String) -> Result<(), AppError> {
    let conn = db.conn()?;
    crate::task_core::complete_instance(&conn, &instance_id, false, &repository::now())?;
    Ok(())
}

#[cfg(test)]
mod unified_backup_tests {
    use super::*;
    #[test]
    fn restore_preparation_scrubs_credentials_and_logs_without_mutating_source() {
        let dir = std::env::temp_dir().join(format!("timeweave-prepare-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join("source.db");
        let prepared = dir.join("prepared.db");
        {
            let conn = Connection::open(&source).unwrap();
            crate::task_core::initialize(&conn).unwrap();
            for (key, value) in [
                ("agent_llm_api_key", "test-secret"),
                ("agent_api_key_status", "configured"),
                ("dock_icon_hidden", "false"),
                ("icloud_enabled", "true"),
            ] {
                repository::set_pref(&conn, key, value).unwrap();
            }
            conn.execute(
                "INSERT INTO task_proposals VALUES ('p','[]','{}','now','pending')",
                [],
            )
            .unwrap();
        }
        let live = Connection::open(&source).unwrap();
        live.pragma_update(None, "journal_mode", "WAL").unwrap();
        repository::set_pref(&live, "default_duration_minutes", "45").unwrap();
        prepare_restore_snapshot(&source, &prepared, Some("true")).unwrap();
        let conn = Connection::open(&prepared).unwrap();
        assert_eq!(
            repository::get_pref(&conn, "default_duration_minutes")
                .unwrap()
                .as_deref(),
            Some("45")
        );
        assert_eq!(
            repository::get_pref(&conn, "agent_llm_api_key").unwrap(),
            None
        );
        assert_eq!(
            repository::get_pref(&conn, "agent_api_key_status").unwrap(),
            None
        );
        assert_eq!(
            repository::get_pref(&conn, "dock_icon_hidden")
                .unwrap()
                .as_deref(),
            Some("true")
        );
        assert_eq!(
            repository::get_pref(&conn, "icloud_enabled")
                .unwrap()
                .as_deref(),
            Some("false")
        );
        assert_eq!(
            conn.query_row("SELECT count(*) FROM task_proposals", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        let original = Connection::open(&source).unwrap();
        assert_eq!(
            repository::get_pref(&original, "agent_llm_api_key")
                .unwrap()
                .as_deref(),
            Some("test-secret")
        );
        drop(original);
        drop(conn);
        drop(live);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn create_dto_defaults_are_valid_in_the_unified_domain() {
        let dto: CreateTaskDto = serde_json::from_str(r#"{"title":"任务"}"#).unwrap();
        assert_eq!(dto.status, "pending");
        assert_eq!(default_scheduled_status(), "pending");
    }

    #[test]
    fn v2_backup_round_trip_keeps_projects_and_associations() {
        let dir =
            std::env::temp_dir().join(format!("timeweave-project-backup-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join("source.db");
        let first_backup = dir.join("first.db");
        let prepared = dir.join("prepared.db");
        let second_backup = dir.join("second.db");
        let prepared_again = dir.join("prepared-again.db");
        let task_id;
        let project_id;
        {
            let conn = Connection::open(&source).unwrap();
            crate::task_core::initialize(&conn).unwrap();
            let task = repository::create_task(
                &conn,
                TaskInput {
                    tags: vec!["客户".into()],
                    title: "项目备份任务".into(),
                    markdown_content: String::new(),
                    status: crate::models::TaskStatus::Pending,
                    priority: 2,
                    visibility: "private".into(),
                    project_id: None,
                    project_name: Some("百胜".into()),
                },
            )
            .unwrap();
            task_id = task.id;
            project_id = task.project.unwrap().id;
            conn.execute("VACUUM INTO ?1", [first_backup.to_string_lossy().as_ref()])
                .unwrap();
        }
        let preview = inspect_backup_file(&first_backup).unwrap();
        assert_eq!(preview.schema_version, 2);
        assert_eq!(preview.data_summary.project_count, 1);
        assert_eq!(preview.data_summary.task_count, 1);

        prepare_restore_snapshot(&first_backup, &prepared, None).unwrap();
        {
            let conn = Connection::open(&prepared).unwrap();
            let restored = repository::get_task(&conn, &task_id).unwrap().unwrap();
            assert_eq!(restored.project.unwrap().id, project_id);
            assert_eq!(repository::list_projects(&conn).unwrap()[0].name, "百胜");
            conn.execute("VACUUM INTO ?1", [second_backup.to_string_lossy().as_ref()])
                .unwrap();
        }
        prepare_restore_snapshot(&second_backup, &prepared_again, None).unwrap();
        let conn = Connection::open(&prepared_again).unwrap();
        assert_eq!(
            repository::get_task(&conn, &task_id)
                .unwrap()
                .unwrap()
                .project
                .unwrap()
                .name,
            "百胜"
        );
        assert_eq!(repository::list_projects(&conn).unwrap().len(), 1);
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn v1_backup_is_migrated_during_restore_preparation() {
        let dir =
            std::env::temp_dir().join(format!("timeweave-v1-backup-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join("v1.db");
        let prepared = dir.join("prepared.db");
        {
            let conn = Connection::open(&source).unwrap();
            conn.execute_batch(crate::task_core::tests::V1_SCHEMA)
                .unwrap();
            conn.pragma_update(None, "application_id", crate::task_core::FORMAT_ID)
                .unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
            conn.execute_batch(
                "INSERT INTO task_definitions(id,title,created_at,updated_at) VALUES ('t1','v1 任务','2026-11-01T09:00:00','2026-11-01T09:00:00');
                 INSERT INTO task_instances(id,task_id,state) VALUES ('i1','t1','pending');
                 INSERT INTO task_tags(task_id,tag) VALUES ('t1','旧标签');",
            )
            .unwrap();
        }
        let preview = inspect_backup_file(&source).unwrap();
        assert_eq!(preview.schema_version, 1);
        assert_eq!(preview.data_summary.project_count, 0);
        prepare_restore_snapshot(&source, &prepared, None).unwrap();
        let conn = Connection::open(&prepared).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, crate::task_core::FORMAT_VERSION);
        assert_eq!(
            conn.query_row(
                "SELECT title FROM task_definitions WHERE id='t1'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "v1 任务"
        );
        assert_eq!(
            conn.query_row("SELECT count(*) FROM task_tags", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            conn.query_row("SELECT count(*) FROM projects", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
