// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() == Some("--agent-mcp-stdio") {
        let Some(database_path) = args.next() else {
            std::process::exit(2)
        };
        let Some(capture_path) = args.next() else {
            std::process::exit(2)
        };
        // This helper needs no inherited settings, credentials, or runtime
        // environment. The database and private capture paths are arguments.
        let inherited_keys = std::env::vars_os().map(|(key, _)| key).collect::<Vec<_>>();
        for key in inherited_keys {
            std::env::remove_var(key);
        }
        std::process::exit(tauri_app_lib::run_agent_mcp_stdio(
            &database_path,
            &capture_path,
        ));
    }
    tauri_app_lib::run()
}
