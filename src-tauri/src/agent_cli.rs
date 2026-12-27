//! Claude Code CLI adapter. The CLI owns its authentication. TimeWeave sends
//! only the current chat context through stdin, disables built-in tools, loads
//! one strict MCP server, and disables CLI session persistence.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
};

use crate::{
    agent,
    agent_sessions::AgentMessage,
    error::AppError,
    models::{AgentProgressEvent, AgentRequestResult, Task},
};

const TOOL_NAMES: [&str; 3] = [
    "mcp__timeweave__query_schedule",
    "mcp__timeweave__find_free_slots",
    "mcp__timeweave__propose_schedule_changes",
];

/// How many CLI turns one agent request may use.
///
/// The schedule tools work on a single day, so a question like "what did I
/// do in the last two weeks" needs one query per day. Four turns could not
/// answer that and the CLI ended the run with `error_max_turns`.
const MAX_TURNS: &str = "20";

/// Upper bound for the tool calls one request may capture.
const MAX_CAPTURED_CALLS: usize = 24;

/// Appends one line to the local request log.
///
/// The log keeps the request id, the executable and the outcome of every
/// Claude Code request, so a request that produced no reply can be traced
/// after the fact.
pub(crate) fn log_request_line(database_path: &Path, line: &str) {
    let Some(directory) = database_path.parent() else {
        return;
    };
    let path = directory.join("agent-request.log");
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(
            file,
            "--- {} --- {}",
            chrono::Local::now().to_rfc3339(),
            line
        );
    }
}

pub async fn parse_request<F>(
    claude_executable: &Path,
    app_executable: &Path,
    database_path: &Path,
    request_id: &str,
    text: &str,
    today: chrono::NaiveDate,
    tasks: &[Task],
    authorized_task_ids: &[String],
    history: &[AgentMessage],
    mut on_progress: F,
) -> Result<AgentRequestResult, AppError>
where
    F: FnMut(AgentProgressEvent),
{
    // The schedule MCP server is a child process of the CLI. On a machine
    // that just installed the app, the first spawn can fail while the system
    // is still checking the freshly copied bundle. Retry once before the
    // request is reported as broken.
    match parse_request_once(
        claude_executable,
        app_executable,
        database_path,
        request_id,
        text,
        today,
        tasks,
        authorized_task_ids,
        history,
        &mut on_progress,
    )
    .await
    {
        Err(error) if is_schedule_server_startup_failure(&error) => {
            parse_request_once(
                claude_executable,
                app_executable,
                database_path,
                &format!("{request_id}-retry"),
                text,
                today,
                tasks,
                authorized_task_ids,
                history,
                &mut on_progress,
            )
            .await
        }
        result => result,
    }
}

/// Whether the failure means the schedule MCP server did not start.
fn is_schedule_server_startup_failure(error: &AppError) -> bool {
    error.to_string().contains("日程工具服务未能启动")
}

async fn parse_request_once<F>(
    claude_executable: &Path,
    app_executable: &Path,
    database_path: &Path,
    request_id: &str,
    text: &str,
    today: chrono::NaiveDate,
    tasks: &[Task],
    authorized_task_ids: &[String],
    history: &[AgentMessage],
    mut on_progress: F,
) -> Result<AgentRequestResult, AppError>
where
    F: FnMut(AgentProgressEvent),
{
    let lease = McpLease::create(database_path, app_executable, request_id)?;
    log_request_line(
        database_path,
        &format!(
            "request {request_id} start cli={}",
            claude_executable.display()
        ),
    );
    let tasks_context = agent::build_system_prompt(today, tasks, authorized_task_ids, true, true);
    let conversation = agent::format_conversation_prompt(text, history);
    let prompt = format!(
        "{tasks_context}\n\n用可用日程工具完成查询或生成完整方案；不要声称已经执行更改。工具调用结束后用简短中文回复用户。\n\n{conversation}"
    );
    let input = serde_json::to_vec(&json!({
        "type": "user",
        "message": {"role": "user", "content": prompt}
    }))?;

    let mut command = Command::new(claude_executable);
    command
        .arg("--print")
        .arg("--bare")
        .arg("--no-session-persistence")
        .arg("--disable-slash-commands")
        .arg("--setting-sources=user")
        .arg("--max-turns")
        .arg(MAX_TURNS)
        .arg("--input-format")
        .arg("stream-json")
        .arg("--output-format")
        .arg("stream-json")
        .arg("--include-partial-messages")
        .arg("--verbose")
        .arg("--tools=")
        .arg(format!("--allowedTools={}", TOOL_NAMES.join(",")))
        .arg("--strict-mcp-config")
        .arg(format!("--mcp-config={}", lease.config_path.display()))
        .current_dir(&lease.working_dir)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for key in ["HOME", "PATH", "LANG", "USER", "CLAUDE_CONFIG_DIR"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }

    let timing = crate::agent_mcp::CliTiming::start(database_path, &lease.capture_path, request_id);
    let mut child = command
        .spawn()
        .map_err(|_| AppError::validation("无法启动 Claude Code；请检查安装状态"))?;
    timing.spawned();
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| AppError::validation("Claude Code 输入通道不可用"))?;
    stdin.write_all(&input).await?;
    stdin.write_all(b"\n").await?;
    stdin.shutdown().await?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::validation("Claude Code 输出通道不可用"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::validation("Claude Code 错误通道不可用"))?;
    let stderr_log = database_path
        .parent()
        .map(|directory| directory.join("agent-cli-stderr.log"));
    let init_log_path = database_path
        .parent()
        .map(|directory| directory.join("agent-cli-init.log"));
    let stderr_log_for_task = stderr_log.clone();
    let stderr_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr);
        let mut captured = String::new();
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line).await {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    captured.push_str(&line);
                    if captured.len() > 8_192 {
                        let cut = captured.len() - 8_192;
                        captured = captured[cut..].to_string();
                    }
                }
            }
        }
        // The CLI writes the reason for a failed run to stderr, and the app
        // shows only the error message. Keep the tail in a local log so a
        // failed agent request can be diagnosed after the fact.
        if let Some(path) = stderr_log_for_task {
            if !captured.trim().is_empty() {
                use std::io::Write;
                if let Ok(mut file) = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(path)
                {
                    let _ = writeln!(file, "--- {} ---", chrono::Local::now().to_rfc3339());
                    let _ = file.write_all(captured.as_bytes());
                }
            }
        }
    });

    let run = run_child(
        &mut child,
        stdout,
        &lease.capture_path,
        init_log_path.as_deref(),
        &mut on_progress,
    );
    let run_result = tokio::time::timeout(Duration::from_secs(240), run)
        .await
        .map_err(|_| AppError::validation("Claude Code 请求超时"));
    let _ = stderr_task.await;
    let output = match run_result {
        Ok(result) => match result {
            Ok(output) => output,
            Err(error) => {
                log_request_line(
                    database_path,
                    &format!("request {request_id} failed: {error}"),
                );
                return Err(error);
            }
        },
        Err(error) => {
            log_request_line(
                database_path,
                &format!("request {request_id} failed: {error}"),
            );
            return Err(error);
        }
    };
    if output.get("subtype").and_then(Value::as_str) == Some("error_max_turns") {
        log_request_line(
            database_path,
            &format!("request {request_id} failed: tool calls ran out"),
        );
        return Err(AppError::validation(
            "Agent 本轮工具调用次数用尽；请按更小的日期区间分批提问，例如一次查一周",
        ));
    }
    if output
        .get("result")
        .and_then(Value::as_str)
        .is_some_and(contains_dsml)
    {
        return Err(AppError::validation(
            "Claude Code 的模型端点返回了未经解析的工具调用。请检查端点是否支持 Claude Code 工具调用，或切换 Agent 提供方后重试。",
        ));
    }
    let response_text = output
        .get("result")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|result| !result.is_empty() && result.chars().count() <= 8_000)
        .map(str::to_string);
    let Some(response_text) = response_text else {
        log_request_line(
            database_path,
            &format!(
                "request {request_id} failed: empty reply, result={}",
                output
                    .get("result")
                    .map(Value::to_string)
                    .unwrap_or_else(|| "missing".to_string())
            ),
        );
        return Err(AppError::validation(
            "Claude Code 没有返回有效回复；请重试或缩短提问范围",
        ));
    };
    log_request_line(
        database_path,
        &format!(
            "request {request_id} ok reply_chars={}",
            response_text.chars().count()
        ),
    );
    let result = AgentRequestResult {
        intent: agent::parse_agent_intent(text, today),
        candidates: agent::match_tasks(tasks, text),
        source: "llm".into(),
        response_text: Some(response_text),
        tool_call: read_captured_tool_call(&lease.capture_path)?,
        tool_response: None,
    };
    if let Some(call) = result.tool_call.as_ref() {
        on_progress(AgentProgressEvent::ToolFinished {
            name: call.name.clone(),
        });
    }
    Ok(result)
}

#[cfg(all(test, unix))]
#[tokio::test]
async fn claude_requests_partial_output_and_forwards_text_before_result() {
    use std::os::unix::fs::PermissionsExt;
    let id = uuid::Uuid::new_v4().to_string();
    let dir = std::env::temp_dir().join(format!("tw-stream-test-{id}"));
    std::fs::create_dir(&dir).unwrap();
    let cli = dir.join("fake-claude");
    std::fs::write(
        &cli,
        r#"#!/bin/sh
read -r input
case " $* " in *" --include-partial-messages "*) ;; *) exit 1 ;; esac
echo '{"type":"system","subtype":"init","tools":[]}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"first"}}}'
echo '{"type":"result","subtype":"success","result":"first and last"}'
"#,
    )
    .unwrap();
    std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o700)).unwrap();
    let mut events = Vec::new();
    let result = parse_request(
        &cli,
        &cli,
        &dir.join("test.db"),
        &id,
        "hello",
        chrono::Local::now().date_naive(),
        &[],
        &[],
        &[],
        |event| events.push(event),
    )
    .await;
    std::fs::remove_dir_all(dir).unwrap();
    assert_eq!(
        result.unwrap().response_text.as_deref(),
        Some("first and last")
    );
    assert!(
        matches!(events.as_slice(), [AgentProgressEvent::TextDelta { text }] if text == "first")
    );
}

fn contains_dsml(text: &str) -> bool {
    let normalized: String = text
        .chars()
        .filter(|character| !character.is_whitespace() && *character != '\u{feff}')
        .map(|character| if character == '｜' { '|' } else { character })
        .collect();
    normalized.contains("<||DSML||") || normalized.contains("</||DSML||")
}

fn streamable_reply_prefix<'a>(text: &'a str, holding_markup: &mut bool) -> &'a str {
    if *holding_markup {
        return "";
    }
    if let Some(index) = text.find('<') {
        *holding_markup = true;
        return &text[..index];
    }
    text
}

#[cfg(test)]
#[test]
fn dsml_protocol_is_recognized_and_held_across_stream_chunks() {
    assert!(contains_dsml("<｜｜DSML｜｜calls>"));
    assert!(contains_dsml("< | | DSML | | invoke>"));
    assert!(contains_dsml("</｜｜DSML｜｜parameter>"));
    assert!(!contains_dsml("今天有两项任务，预计用时 < 2 小时。"));
    let mut holding = false;
    assert_eq!(
        streamable_reply_prefix("正在查询<｜", &mut holding),
        "正在查询"
    );
    assert_eq!(
        streamable_reply_prefix("｜DSML｜｜calls>", &mut holding),
        ""
    );
}

async fn run_child<F>(
    child: &mut Child,
    stdout: tokio::process::ChildStdout,
    capture_path: &Path,
    init_log_path: Option<&Path>,
    on_progress: &mut F,
) -> Result<Value, AppError>
where
    F: FnMut(AgentProgressEvent),
{
    let mut lines = BufReader::new(stdout).lines();
    let mut initialized = false;
    let mut final_output = None;
    let mut started_tools = HashSet::new();
    let mut holding_markup = false;
    while let Some(line) = lines.next_line().await? {
        if line.len() > 2_000_000 {
            let _ = child.start_kill();
            return Err(AppError::validation("Claude Code 输出超过大小限制"));
        }
        let Ok(event) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        match event.get("type").and_then(Value::as_str) {
            Some("system") if event.get("subtype").and_then(Value::as_str) == Some("init") => {
                // Keep the CLI's own view of the tool set and the MCP
                // connection in the local log: it is the only place that
                // explains why a request produced no schedule tool call.
                if let Some(path) = init_log_path {
                    if let Ok(mut file) = std::fs::OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open(path)
                    {
                        use std::io::Write;
                        let _ = writeln!(file, "--- {} ---", chrono::Local::now().to_rfc3339());
                        let _ = writeln!(
                            file,
                            "tools: {}",
                            event.get("tools").map(Value::to_string).unwrap_or_default()
                        );
                        let _ = writeln!(
                            file,
                            "mcp_servers: {}",
                            event
                                .get("mcp_servers")
                                .map(Value::to_string)
                                .unwrap_or_default()
                        );
                    }
                }
                let actual = event
                    .get("tools")
                    .and_then(Value::as_array)
                    .map(|tools| {
                        tools
                            .iter()
                            .filter_map(Value::as_str)
                            .map(str::to_owned)
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                // Claude Code lists the MCP tools it discovered, and the list
                // is discovered asynchronously. A tool the CLI may use that is
                // outside the schedule whitelist is a real permission problem
                // and stops the run. A tool that is merely missing from the
                // report is not: the CLI still refuses to run it, because the
                // run is started with `--tools=` and an explicit allow list.
                let unexpected = actual
                    .iter()
                    .filter(|name| !TOOL_NAMES.contains(&name.as_str()))
                    .cloned()
                    .collect::<Vec<_>>();
                if !unexpected.is_empty() {
                    let _ = child.start_kill();
                    return Err(AppError::validation(format!(
                        "Claude Code 请求了日程白名单以外的工具：{}",
                        unexpected.join("、")
                    )));
                }
                // The schedule tools live in the MCP server. Only an explicit
                // failure stops the run: the MCP connection is established
                // asynchronously, so the init event can still report the
                // server as "connecting" while the tools are about to show
                // up. Treating that as a failure aborted valid runs.
                if let Some(servers) = event.get("mcp_servers").and_then(Value::as_array) {
                    let failed = servers.iter().any(|server| {
                        server.get("name").and_then(Value::as_str) == Some("timeweave")
                            && server.get("status").and_then(Value::as_str) == Some("failed")
                    });
                    if failed {
                        let _ = child.start_kill();
                        return Err(AppError::validation(
                            "日程工具服务未能启动，无法与 Agent 对话。若是从拷贝的安装包运行，\
                             请先执行 xattr -dr com.apple.quarantine /Applications/TimeWeave.app 后重试",
                        ));
                    }
                }
                initialized = true;
            }
            Some("stream_event") => {
                let event = &event["event"];
                match event.get("type").and_then(Value::as_str) {
                    Some("content_block_start") => {
                        let block = &event["content_block"];
                        if block.get("type").and_then(Value::as_str) == Some("tool_use") {
                            let qualified = block
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or_default();
                            if !TOOL_NAMES.contains(&qualified) {
                                let _ = child.start_kill();
                                return Err(AppError::validation(
                                    "Claude Code 请求了白名单以外的工具",
                                ));
                            }
                            let name = qualified
                                .strip_prefix("mcp__timeweave__")
                                .unwrap_or(qualified);
                            let index = event
                                .get("index")
                                .and_then(Value::as_u64)
                                .unwrap_or_default();
                            started_tools.insert(index);
                            on_progress(AgentProgressEvent::ToolStarted {
                                name: name.to_string(),
                            });
                        }
                    }
                    Some("content_block_delta") => {
                        let delta = &event["delta"];
                        if delta.get("type").and_then(Value::as_str) == Some("text_delta") {
                            if let Some(text) = delta.get("text").and_then(Value::as_str) {
                                let text = streamable_reply_prefix(text, &mut holding_markup);
                                if text.is_empty() {
                                    continue;
                                }
                                on_progress(AgentProgressEvent::TextDelta {
                                    text: text.to_string(),
                                });
                            }
                        }
                    }
                    Some("content_block_stop") => {
                        let index = event
                            .get("index")
                            .and_then(Value::as_u64)
                            .unwrap_or_default();
                        if started_tools.remove(&index) {
                            // The operation result is verified and dispatched by
                            // the app once the CLI returns the captured call.
                        }
                    }
                    _ => {}
                }
            }
            Some("result") => {
                final_output = Some(event);
                // Claude's stream-json print mode can keep stdout open after its
                // terminal result while MCP subprocesses remain attached. The
                // result event is the complete response; close the CLI now so
                // the bounded MCP helper also receives EOF.
                let _ = child.start_kill();
                break;
            }
            _ => {}
        }
    }
    if !initialized {
        let _ = child.start_kill();
        return Err(AppError::validation("Claude Code 未提供可验证的工具清单"));
    }
    let _ = child.wait().await?;
    if capture_path.exists() {
        let captured: Vec<crate::models::AgentToolCall> =
            serde_json::from_slice(&std::fs::read(capture_path)?)?;
        if captured.is_empty() || captured.len() > MAX_CAPTURED_CALLS {
            return Err(AppError::validation("Claude Code 的日程工具调用次数无效"));
        }
    }
    final_output.ok_or_else(|| AppError::validation("Claude Code 未返回最终结果"))
}

fn read_captured_tool_call(path: &Path) -> Result<Option<crate::models::AgentToolCall>, AppError> {
    if !path.exists() {
        return Ok(None);
    }
    let calls: Vec<crate::models::AgentToolCall> = serde_json::from_slice(&std::fs::read(path)?)?;
    Ok(calls
        .iter()
        .rev()
        .find(|call| call.name == "propose_schedule_changes")
        .or_else(|| calls.last())
        .cloned())
}

struct McpLease {
    working_dir: PathBuf,
    config_path: PathBuf,
    capture_path: PathBuf,
}

impl McpLease {
    fn create(
        database_path: &Path,
        app_executable: &Path,
        request_id: &str,
    ) -> Result<Self, AppError> {
        let working_dir = std::env::temp_dir().join(format!("timeweave-agent-{request_id}"));
        std::fs::create_dir(&working_dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&working_dir, std::fs::Permissions::from_mode(0o700))?;
        }
        let config_path = working_dir.join("mcp.json");
        let capture_path = working_dir.join("tool-call.json");
        let config = json!({
            "mcpServers": {
                "timeweave": {
                    "command": app_executable,
                    "args": ["--agent-mcp-stdio", database_path, &capture_path]
                }
            }
        });
        std::fs::write(&config_path, serde_json::to_vec(&config)?)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&config_path, std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(Self {
            working_dir,
            config_path,
            capture_path,
        })
    }
}

impl Drop for McpLease {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.working_dir);
    }
}
