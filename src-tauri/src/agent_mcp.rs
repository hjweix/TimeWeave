//! A narrowly scoped stdio MCP server used by local CLI Agent adapters.
//! It opens the app database read-only and delegates only the three schedule
//! tools already validated by the in-process Agent dispatcher.

use std::{
    io::{BufRead, Write},
    path::Path,
};

use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};

use crate::{commands, error::AppError, models::AgentToolCall};

const SERVER_NAME: &str = "timeweave";
const ALLOWED_TOOLS: [&str; 3] = [
    "query_schedule",
    "find_free_slots",
    "propose_schedule_changes",
];

// Kept inside the per-request private lease. A missing handshake is unknown,
// never a zero-duration connection.
pub(crate) struct CliTiming<'a> {
    database: &'a Path,
    capture: &'a Path,
    id: &'a str,
    start: std::time::Instant,
    wall_ms: i64,
}

impl<'a> CliTiming<'a> {
    pub fn start(database: &'a Path, capture: &'a Path, id: &'a str) -> Self {
        Self {
            database,
            capture,
            id,
            start: std::time::Instant::now(),
            wall_ms: chrono::Utc::now().timestamp_millis(),
        }
    }

    pub fn spawned(&self) {
        crate::agent_cli::log_request_line(
            self.database,
            &format!(
                "request {} spawn_us={}",
                self.id,
                self.start.elapsed().as_micros()
            ),
        );
    }
}

impl Drop for CliTiming<'_> {
    fn drop(&mut self) {
        let path = self.capture.with_extension("ready");
        if let Some(ms) = std::fs::read_to_string(path)
            .ok()
            .and_then(|v| v.parse::<i64>().ok())
            .and_then(|v| v.checked_sub(self.wall_ms))
            .filter(|v| *v >= 0)
        {
            crate::agent_cli::log_request_line(
                self.database,
                &format!("request {} spawn_to_mcp_ready_ms={ms}", self.id),
            );
        }
    }
}

pub fn serve_stdio(database_path: &Path, capture_path: &Path) -> Result<(), AppError> {
    let conn = open_database_with_retry(database_path)?;
    // The connection is read-only already; the pragma is a second guard.
    let _ = conn.pragma_update(None, "query_only", "ON");
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let line = line?;
        let request: Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(_) => continue,
        };
        let id = request.get("id").cloned();
        let Some(method) = request.get("method").and_then(Value::as_str) else {
            continue;
        };
        if method == "notifications/initialized" {
            if let Ok(mut marker) = std::fs::File::create_new(capture_path.with_extension("ready"))
            {
                let _ = write!(marker, "{}", chrono::Utc::now().timestamp_millis());
            }
        }
        if method.starts_with("notifications/") {
            continue;
        }
        let response = match method {
            "initialize" => Ok(json!({
                "protocolVersion": request.pointer("/params/protocolVersion")
                    .and_then(Value::as_str).unwrap_or("2025-03-26"),
                "capabilities": {"tools": {"listChanged": false}},
                "serverInfo": {"name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION")}
            })),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({ "tools": mcp_tool_catalog() })),
            "tools/call" => call_tool(&conn, &request, capture_path),
            _ => Err(AppError::validation("不支持的 MCP 方法")),
        };
        let Some(id) = id else { continue };
        let payload = match response {
            Ok(result) => json!({"jsonrpc":"2.0", "id":id, "result":result}),
            Err(error) => json!({"jsonrpc":"2.0", "id":id, "error":{
                "code": -32000,
                "message": error.to_string()
            }}),
        };
        serde_json::to_writer(&mut stdout, &payload)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
    }
    Ok(())
}

/// Opens the schedule database for reading.
///
/// The MCP server is started by the agent CLI while the app itself may still
/// be writing, so a transient lock or a database file that is being replaced
/// must not kill the server: the CLI would then report that no schedule tools
/// are available and the request would fail before the agent could answer.
fn open_database_with_retry(database_path: &Path) -> Result<Connection, AppError> {
    // A fresh machine may not have the schedule database yet: the app creates
    // it on its first launch. The MCP server must still start, otherwise the
    // CLI reports the schedule tools as unavailable and the agent cannot
    // answer at all.
    if !database_path.exists() {
        for _ in 0..20 {
            if database_path.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    }
    if !database_path.exists() {
        // Serve an empty schedule instead of exiting, so the agent can still
        // answer that there is nothing scheduled.
        return Connection::open_in_memory()
            .map_err(|error| AppError::validation(format!("日程数据库不可用：{error}")));
    }
    let mut last_error = None;
    for _ in 0..6 {
        match Connection::open_with_flags(
            database_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        ) {
            Ok(conn) => return Ok(conn),
            Err(error) => {
                last_error = Some(AppError::validation(format!(
                    "日程数据库暂时不可读：{error}"
                )))
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
    }
    Err(last_error.unwrap_or_else(|| AppError::validation("日程数据库不可读")))
}

fn mcp_tool_catalog() -> Vec<Value> {
    crate::agent::schedule_tool_definitions()
        .into_iter()
        .map(|tool| {
            json!({
                "name": tool.name,
                "description": tool.description,
                "inputSchema": tool.parameters,
                // Every exposed tool is read-only: proposal generation validates
                // a candidate but never stages or applies it. This lets MCP hosts
                // distinguish safe reads from schedule writes at approval time.
                "annotations": {
                    "readOnlyHint": true,
                    "destructiveHint": false,
                    "idempotentHint": true,
                    "openWorldHint": false
                }
            })
        })
        .collect()
}

fn call_tool(conn: &Connection, request: &Value, capture_path: &Path) -> Result<Value, AppError> {
    let params = request
        .get("params")
        .ok_or_else(|| AppError::validation("MCP 工具参数缺失"))?;
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::validation("MCP 工具名称缺失"))?;
    let tool_name = name.strip_prefix("mcp__timeweave__").unwrap_or(name);
    if !ALLOWED_TOOLS.contains(&tool_name) {
        return Err(AppError::validation("MCP 工具不在日程 Agent 白名单中"));
    }
    let arguments = params
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let call = AgentToolCall {
        name: tool_name.to_string(),
        arguments,
    };
    let response = commands::dispatch_agent_read_tool(conn, &call)?;
    record_tool_call(capture_path, &call)?;
    Ok(json!({
        "content": [{"type":"text", "text": serde_json::to_string(&response)?}],
        "structuredContent": serde_json::to_value(response)?,
        "isError": false
    }))
}

fn record_tool_call(path: &Path, call: &AgentToolCall) -> Result<(), AppError> {
    // Read tools work on a single day, so a question about a whole week or a
    // whole fortnight needs one call per day. Three calls made such a
    // question impossible to answer, so the read budget is wide enough for
    // roughly two weeks of days. The proposal tool stays exclusive: once a
    // full plan is produced the turn may not touch the schedule again.
    const MAX_READ_CALLS_PER_TURN: usize = 16;
    let mut calls = if path.exists() {
        serde_json::from_slice::<Vec<AgentToolCall>>(&std::fs::read(path)?)?
    } else {
        Vec::new()
    };
    if calls
        .iter()
        .any(|previous| previous.name == "propose_schedule_changes")
    {
        return Err(AppError::validation("生成完整方案后不能继续调用其他工具"));
    }
    if call.name != "propose_schedule_changes" {
        let read_calls = calls
            .iter()
            .filter(|previous| previous.name != "propose_schedule_changes")
            .count();
        if read_calls >= MAX_READ_CALLS_PER_TURN {
            return Err(AppError::validation(format!(
                "每轮最多调用 {MAX_READ_CALLS_PER_TURN} 次日程查询工具"
            )));
        }
    }
    calls.push(call.clone());
    let bytes = serde_json::to_vec(&calls)?;
    let mut file = if path.exists() {
        std::fs::OpenOptions::new()
            .write(true)
            .truncate(true)
            .open(path)?
    } else {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)?
    };
    file.write_all(&bytes)?;
    file.flush()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_list_exposes_only_the_three_schedule_functions() {
        let tools = mcp_tool_catalog();
        let names = tools
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(names, ALLOWED_TOOLS);
        assert!(tools.iter().all(|tool| {
            tool["annotations"]["readOnlyHint"] == true
                && tool["annotations"]["destructiveHint"] == false
                && tool["annotations"]["idempotentHint"] == true
                && tool["annotations"]["openWorldHint"] == false
        }));
    }

    #[test]
    fn rejects_non_schedule_tools_before_dispatch() {
        let conn = Connection::open_in_memory().unwrap();
        let capture =
            std::env::temp_dir().join(format!("tw-agent-mcp-{}.json", uuid::Uuid::new_v4()));
        let request = json!({"params":{"name":"mcp__timeweave__run_shell","arguments":{}}});
        let error = call_tool(&conn, &request, &capture).unwrap_err();
        assert!(error.to_string().contains("白名单"));
        assert!(!capture.exists());
    }

    #[test]
    fn allows_bounded_reads_before_one_terminal_proposal() {
        let capture =
            std::env::temp_dir().join(format!("tw-agent-mcp-{}.json", uuid::Uuid::new_v4()));
        let query = AgentToolCall {
            name: "query_schedule".into(),
            arguments: json!({"date":"2026-10-10"}),
        };
        let proposal = AgentToolCall {
            name: "propose_schedule_changes".into(),
            arguments: json!({"summary":"安排任务","changes":[]}),
        };
        record_tool_call(&capture, &query).unwrap();
        record_tool_call(&capture, &proposal).unwrap();
        let later_query = record_tool_call(&capture, &query).unwrap_err();
        assert!(later_query.to_string().contains("完整方案后"));
        let saved: Vec<AgentToolCall> =
            serde_json::from_slice(&std::fs::read(&capture).unwrap()).unwrap();
        assert_eq!(
            saved
                .iter()
                .map(|item| item.name.as_str())
                .collect::<Vec<_>>(),
            ["query_schedule", "propose_schedule_changes"]
        );
        let _ = std::fs::remove_file(capture);
    }

    #[test]
    fn allows_a_read_call_per_day_of_a_two_week_question() {
        let capture =
            std::env::temp_dir().join(format!("tw-agent-mcp-{}.json", uuid::Uuid::new_v4()));
        let query = AgentToolCall {
            name: "query_schedule".into(),
            arguments: json!({"date":"2026-10-10"}),
        };
        for _ in 0..16 {
            record_tool_call(&capture, &query).unwrap();
        }
        let overflow = record_tool_call(&capture, &query).unwrap_err();
        assert!(overflow.to_string().contains("日程查询工具"));
        let saved: Vec<AgentToolCall> =
            serde_json::from_slice(&std::fs::read(&capture).unwrap()).unwrap();
        assert_eq!(saved.len(), 16);
        let _ = std::fs::remove_file(capture);
    }
}
