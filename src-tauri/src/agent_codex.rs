//! Restricted Codex CLI adapter. Codex owns its ChatGPT authentication. Each
//! turn runs ephemerally from a private empty directory, with command/file
//! tools disabled and only the allowlisted TimeWeave MCP tools configured.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use serde_json::Value;
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, Command},
};

use crate::{
    agent,
    agent_sessions::AgentMessage,
    error::AppError,
    models::{AgentProgressEvent, AgentRequestResult, AgentToolCall, Task},
};

const ALLOWED_TOOLS: [&str; 3] = [
    "query_schedule",
    "find_free_slots",
    "propose_schedule_changes",
];
const DISABLED_FEATURES: [&str; 11] = [
    "shell_tool",
    "unified_exec",
    "multi_agent",
    "goals",
    "plugins",
    "image_generation",
    "computer_use",
    "browser_use",
    "view_image",
    "memories",
    "apps",
];

pub async fn parse_request<F>(
    codex_executable: &Path,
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
    let check = std::time::Instant::now();
    let disabled_features = disabled_feature_names(codex_executable).await?;
    crate::agent_cli::log_request_line(
        database_path,
        &format!(
            "request {request_id} features_ms={}",
            check.elapsed().as_millis()
        ),
    );
    let lease = CodexLease::create(request_id)?;
    let prompt = format!(
        "{}\n\n使用提供的日程工具查询或生成完整方案；不要声称已经执行变更。工具调用结束后用简短中文回复。\n\n{}",
        agent::build_system_prompt(today, tasks, authorized_task_ids, true, true),
        agent::format_conversation_prompt(text, history),
    );

    let mut command = Command::new(codex_executable);
    command
        .arg("exec")
        .arg("--ignore-user-config")
        .arg("--strict-config")
        .arg("--ephemeral")
        .arg("--json")
        .arg("--sandbox")
        .arg("read-only")
        .arg("--skip-git-repo-check")
        .arg("-C")
        .arg(&lease.working_dir)
        .args(
            disabled_features
                .iter()
                .flat_map(|feature| ["--disable", feature.as_str()]),
        )
        .arg("--config")
        .arg("tools.update_plan.enabled=false")
        .arg("--config")
        .arg("tools.experimental_request_user_input.enabled=false")
        .arg("--config")
        .arg("web_search=\"disabled\"")
        .arg("--config")
        .arg("mcp_servers.timeweave.enabled=true")
        .arg("--config")
        .arg("mcp_servers.timeweave.required=true")
        .arg("--config")
        .arg("mcp_servers.timeweave.default_tools_approval_mode=\"auto\"")
        .arg("--config")
        .arg(format!(
            "mcp_servers.timeweave.enabled_tools={}",
            serde_json::to_string(&ALLOWED_TOOLS)?
        ))
        .arg("--config")
        .arg(format!(
            "mcp_servers.timeweave.command={}",
            serde_json::to_string(&app_executable.to_string_lossy().to_string())?
        ))
        .arg("--config")
        .arg(format!(
            "mcp_servers.timeweave.args={}",
            serde_json::to_string(&[
                "--agent-mcp-stdio".to_string(),
                database_path.to_string_lossy().to_string(),
                lease.capture_path.to_string_lossy().to_string(),
            ])?
        ))
        .arg(prompt)
        .current_dir(&lease.working_dir)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    // Keep the paths Codex needs for its installation and sign-in, plus the
    // machine's explicit network routing. Do not inherit application API keys,
    // shell setup, task identity, or other unrelated process environment.
    for key in [
        "HOME",
        "PATH",
        "LANG",
        "USER",
        "CODEX_HOME",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "NO_PROXY",
    ] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }

    let timing = crate::agent_mcp::CliTiming::start(database_path, &lease.capture_path, request_id);
    let mut child = command
        .spawn()
        .map_err(|_| AppError::validation("无法启动 Codex CLI；请检查安装状态"))?;
    timing.spawned();
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::validation("Codex 输出通道不可用"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::validation("Codex 错误通道不可用"))?;
    let stderr_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr);
        let mut sink = tokio::io::sink();
        let _ = tokio::io::copy(&mut reader, &mut sink).await;
    });

    let run = read_events(&mut child, stdout, &lease.capture_path, &mut on_progress);
    let response = tokio::time::timeout(Duration::from_secs(180), run)
        .await
        .map_err(|_| AppError::validation("Codex 请求超时"))??;
    let status = child.wait().await?;
    let _ = stderr_task.await;
    if !status.success() {
        return Err(AppError::validation(
            "Codex 请求失败；请检查 CLI 登录状态与模型可用性",
        ));
    }

    let response_text = response.trim().chars().take(8_000).collect::<String>();
    if response_text.is_empty() {
        return Err(AppError::validation("Codex 没有返回有效回复"));
    }
    Ok(AgentRequestResult {
        intent: agent::parse_agent_intent(text, today),
        candidates: agent::match_tasks(tasks, text),
        source: "llm".into(),
        response_text: Some(response_text),
        tool_call: read_captured_tool_call(&lease.capture_path)?,
        tool_response: None,
    })
}

async fn disabled_feature_names(codex_executable: &Path) -> Result<Vec<String>, AppError> {
    let mut command = Command::new(codex_executable);
    command
        .arg("features")
        .arg("list")
        .env_clear()
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for key in ["HOME", "PATH", "LANG", "USER", "CODEX_HOME"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    let output = tokio::time::timeout(Duration::from_secs(5), command.output())
        .await
        .map_err(|_| AppError::validation("无法检查 Codex 工具权限能力"))??;
    if !output.status.success() {
        return Err(AppError::validation("当前 Codex 版本无法验证工具权限能力"));
    }
    parse_disabled_features(&String::from_utf8_lossy(&output.stdout))
}

pub(crate) fn parse_disabled_features(output: &str) -> Result<Vec<String>, AppError> {
    let mut available = HashSet::new();
    for line in output.lines() {
        let fields = line.split_whitespace().collect::<Vec<_>>();
        if fields.len() < 3 {
            continue;
        }
        let name = fields[0];
        let status = fields[1..fields.len() - 1].join(" ");
        if status != "removed" {
            available.insert(name.to_string());
        }
    }
    if DISABLED_FEATURES
        .iter()
        .any(|name| !available.contains(*name))
    {
        return Err(AppError::validation(
            "当前 Codex 版本缺少已验证的受限工具开关",
        ));
    }
    Ok(DISABLED_FEATURES
        .iter()
        .map(|name| (*name).to_string())
        .collect())
}

async fn read_events<F>(
    child: &mut Child,
    stdout: tokio::process::ChildStdout,
    capture_path: &Path,
    on_progress: &mut F,
) -> Result<String, AppError>
where
    F: FnMut(AgentProgressEvent),
{
    let mut lines = BufReader::new(stdout).lines();
    let mut final_text = String::new();
    let mut tool_started = HashSet::new();
    while let Some(line) = lines.next_line().await? {
        if line.len() > 2_000_000 {
            let _ = child.start_kill();
            return Err(AppError::validation("Codex 输出超过大小限制"));
        }
        let Ok(event) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(kind) = event.get("type").and_then(Value::as_str) else {
            continue;
        };
        if matches!(kind, "turn.failed" | "error") {
            let _ = child.start_kill();
            return Err(AppError::validation(
                "Codex 请求失败；请检查 CLI 登录状态与模型可用性",
            ));
        }
        let Some(item) = event.get("item") else {
            continue;
        };
        let item_type = item.get("type").and_then(Value::as_str);
        match item_type {
            Some("agent_message") => {
                let text = item.get("text").and_then(Value::as_str).unwrap_or_default();
                if text.len() > final_text.len() && text.starts_with(&final_text) {
                    let delta = &text[final_text.len()..];
                    if !delta.is_empty() {
                        on_progress(AgentProgressEvent::TextDelta {
                            text: delta.to_string(),
                        });
                    }
                    final_text = text.to_string();
                } else if kind == "item.completed" && !text.is_empty() {
                    if !final_text.is_empty() {
                        on_progress(AgentProgressEvent::TextDelta { text: "\n".into() });
                    }
                    on_progress(AgentProgressEvent::TextDelta {
                        text: text.to_string(),
                    });
                    final_text = text.to_string();
                }
            }
            Some("mcp_tool_call") => {
                let server = item
                    .get("server")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let name = item.get("tool").and_then(Value::as_str).unwrap_or_default();
                if server != "timeweave" || !ALLOWED_TOOLS.contains(&name) {
                    let _ = child.start_kill();
                    return Err(AppError::validation("Codex 请求了日程白名单以外的工具"));
                }
                let id = item
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or(name)
                    .to_string();
                match kind {
                    "item.started" if tool_started.insert(id.clone()) => {
                        on_progress(AgentProgressEvent::ToolStarted {
                            name: name.to_string(),
                        });
                    }
                    "item.completed" if tool_started.remove(&id) => {
                        on_progress(AgentProgressEvent::ToolFinished {
                            name: name.to_string(),
                        });
                    }
                    _ => {}
                }
            }
            Some("command_execution" | "file_change" | "apply_patch") => {
                let _ = child.start_kill();
                return Err(AppError::validation(
                    "Codex 出现了被禁用的命令或文件工具事件，已中止本轮请求",
                ));
            }
            Some("reasoning" | "user_message" | "plan_update") => {}
            Some(other) => {
                let _ = child.start_kill();
                return Err(AppError::validation(format!(
                    "Codex 出现未批准的 {other} 事件，已中止本轮请求"
                )));
            }
            None => {
                let _ = child.start_kill();
                return Err(AppError::validation(
                    "Codex 返回了无类型事件，已中止本轮请求",
                ));
            }
        }
        if kind == "turn.completed" {
            break;
        }
    }
    if let Some(call) = read_captured_tool_call(capture_path)? {
        if !tool_started.is_empty() {
            return Err(AppError::validation("Codex 日程工具没有正常结束"));
        }
        if !ALLOWED_TOOLS.contains(&call.name.as_str()) {
            return Err(AppError::validation("Codex 日程工具调用超出白名单"));
        }
    }
    Ok(final_text)
}

fn read_captured_tool_call(path: &Path) -> Result<Option<AgentToolCall>, AppError> {
    if !path.exists() {
        return Ok(None);
    }
    let calls: Vec<AgentToolCall> = serde_json::from_slice(&std::fs::read(path)?)?;
    if calls.is_empty() || calls.len() > 3 {
        return Err(AppError::validation("Codex 的日程工具调用次数无效"));
    }
    Ok(calls
        .iter()
        .rev()
        .find(|call| call.name == "propose_schedule_changes")
        .or_else(|| calls.last())
        .cloned())
}

struct CodexLease {
    working_dir: PathBuf,
    capture_path: PathBuf,
}

impl CodexLease {
    fn create(request_id: &str) -> Result<Self, AppError> {
        let working_dir = std::env::temp_dir().join(format!("timeweave-codex-{request_id}"));
        std::fs::create_dir(&working_dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&working_dir, std::fs::Permissions::from_mode(0o700))?;
        }
        let capture_path = working_dir.join("tool-calls.json");
        Ok(Self {
            working_dir,
            capture_path,
        })
    }
}

impl Drop for CodexLease {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.working_dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn disables_only_verified_tool_surfaces_and_preserves_mcp() {
        let names = parse_disabled_features(
            "shell_tool stable true\nunified_exec stable true\nmulti_agent stable true\ngoals stable true\nplugins stable true\nimage_generation stable true\ncomputer_use stable true\nbrowser_use stable true\nview_image stable true\nmemories stable true\napps stable true\nmcp_2026_07_28 under development false\n",
        )
        .unwrap();
        assert_eq!(names, DISABLED_FEATURES);
        assert!(parse_disabled_features("shell_tool stable true\n").is_err());
    }

    #[test]
    fn selects_proposal_as_terminal_tool_result() {
        let path =
            std::env::temp_dir().join(format!("tw-codex-capture-{}.json", uuid::Uuid::new_v4()));
        let calls = vec![
            AgentToolCall {
                name: "query_schedule".into(),
                arguments: json!({"date":"2026-10-11"}),
            },
            AgentToolCall {
                name: "propose_schedule_changes".into(),
                arguments: json!({"summary":"计划","changes":[{"type":"delete","blockId":"b1"}]}),
            },
        ];
        std::fs::write(&path, serde_json::to_vec(&calls).unwrap()).unwrap();
        assert_eq!(
            read_captured_tool_call(&path).unwrap().unwrap().name,
            "propose_schedule_changes"
        );
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn rejects_captured_tools_outside_the_schedule_allowlist() {
        let path =
            std::env::temp_dir().join(format!("tw-codex-capture-{}.json", uuid::Uuid::new_v4()));
        let calls = vec![AgentToolCall {
            name: "exec_command".into(),
            arguments: json!({"cmd":"whoami"}),
        }];
        std::fs::write(&path, serde_json::to_vec(&calls).unwrap()).unwrap();
        let captured = read_captured_tool_call(&path).unwrap().unwrap();
        assert!(!ALLOWED_TOOLS.contains(&captured.name.as_str()));
        let _ = std::fs::remove_file(path);
    }
}
