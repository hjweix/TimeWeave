mod agent;
mod agent_cli;
mod agent_codex;
mod agent_mcp;
mod agent_operations;
mod agent_runs;
mod agent_sessions;
mod commands;
mod db;
mod error;
mod models;
mod repository;
mod secrets;
mod sync;
mod task_core;
mod task_recurrence;
mod task_store;
mod timeutil;
#[cfg(target_os = "macos")]
mod tray;
mod unit_of_work;

#[cfg(test)]
mod contract;
#[cfg(test)]
mod tests;

use db::Database;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // The macOS updater replaces the enclosing bundle. Never let a
            // standalone development binary target its build directory.
            #[cfg(target_os = "macos")]
            if std::env::current_exe()?
                .parent()
                .is_some_and(|dir| dir.ends_with("Contents/MacOS"))
            {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
            }
            let database = Database::open(app.handle())?;
            let agent_sessions = agent_sessions::AgentSessionStore::open(
                &database.path().with_file_name("agent-sessions.db"),
            )?;
            app.manage(agent_runs::AgentRunRegistry::default());
            {
                let mut conn = database.conn()?;
                repository::refresh_schedule_rules(&mut conn)?;
            }
            app.manage(database);
            app.manage(agent_sessions);
            // The tray setup reads the stored Dock visibility choice, so the
            // database has to be managed before it runs.
            #[cfg(target_os = "macos")]
            tray::setup(app)?;
            sync::spawn(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_tasks,
            commands::list_completed_tasks,
            commands::restore_task_instance,
            commands::search_schedule,
            commands::list_planned_tasks,
            commands::set_planned_task,
            commands::get_task,
            commands::create_task,
            commands::update_task,
            commands::set_task_completed,
            commands::list_time_blocks,
            commands::get_time_blocks_for_day,
            commands::get_time_blocks_for_range,
            commands::create_time_block,
            commands::create_scheduled_task,
            commands::reorder_inbox_tasks,
            commands::get_app_preferences,
            commands::update_app_preferences,
            commands::set_agent_api_key,
            commands::clear_agent_api_key,
            commands::update_time_block,
            commands::move_time_block,
            commands::resize_time_block,
            commands::delete_time_block,
            commands::insert_time_block,
            commands::merge_split_group,
            commands::list_tags,
            commands::set_task_tags,
            commands::list_projects,
            commands::set_task_project,
            commands::list_tasks_by_day,
            commands::get_daily_summary,
            commands::get_database_path,
            commands::backup_database,
            commands::inspect_backup,
            commands::restore_database,
            commands::get_icloud_status,
            commands::set_icloud_enabled,
            commands::sync_now,
            commands::save_png_file,
            commands::save_markdown_file,
            commands::find_free_slots,
            commands::parse_agent_intent,
            commands::parse_agent_request,
            commands::cancel_agent_request,
            commands::test_agent_connection,
            commands::get_local_agent_status,
            commands::list_agent_sessions,
            commands::create_agent_session,
            commands::list_agent_messages,
            commands::append_agent_message,
            commands::delete_agent_session,
            commands::clear_agent_history,
            commands::list_agent_task_content_access,
            commands::set_agent_task_content_access,
            commands::prepare_agent_schedule,
            commands::apply_agent_schedule,
            commands::cancel_agent_schedule,
            commands::undo_agent_schedule,
            commands::apply_user_schedule_action,
            commands::undo_user_schedule_action,
            commands::list_reversible_agent_schedules,
            commands::list_operation_history,
            commands::list_schedule_rules,
            commands::create_schedule_rule,
            commands::update_schedule_rule,
            commands::delete_schedule_rule,
            commands::refresh_schedule_rules,
            #[cfg(target_os = "macos")]
            tray::open_main_window,
            #[cfg(target_os = "macos")]
            tray::hide_today_window,
            #[cfg(target_os = "macos")]
            tray::quit_application,
            commands::get_dock_icon_hidden,
            commands::set_dock_icon_hidden,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            #[cfg(target_os = "macos")]
            {
                // The main window is hidden when it is closed, so a Dock click
                // has to bring it back instead of activating an app without
                // any visible window.
                if let tauri::RunEvent::Reopen { .. } = event {
                    let _ = tray::open_main_window(app_handle.clone());
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app_handle, event);
        });
}

/// Alternate binary entry used only as the explicitly configured stdio MCP
/// process for Claude Code. It has no Tauri command surface and uses a
/// read-only SQLite connection.
pub fn run_agent_mcp_stdio(database_path: &str, capture_path: &str) -> i32 {
    match agent_mcp::serve_stdio(
        std::path::Path::new(database_path),
        std::path::Path::new(capture_path),
    ) {
        Ok(()) => 0,
        Err(error) => {
            eprintln!("TimeWeave Agent MCP stopped: {error}");
            1
        }
    }
}
