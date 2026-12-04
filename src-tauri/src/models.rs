use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Pending,
    Completed,
    Cancelled,
}
impl TaskStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
        }
    }
    pub fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "pending" => Ok(Self::Pending),
            "completed" => Ok(Self::Completed),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(format!("unknown task state: {s}")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TimeBlockStatus {
    Planned,
    Completed,
    Cancelled,
}

impl TimeBlockStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            TimeBlockStatus::Planned => "planned",
            TimeBlockStatus::Completed => "completed",
            TimeBlockStatus::Cancelled => "cancelled",
        }
    }

    pub fn from_str(value: &str) -> Result<Self, String> {
        match value {
            "planned" => Ok(TimeBlockStatus::Planned),
            "completed" => Ok(TimeBlockStatus::Completed),
            "cancelled" => Ok(TimeBlockStatus::Cancelled),
            other => Err(format!("unknown block status: {other}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRef {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    pub markdown_content: String,
    pub status: TaskStatus,
    pub priority: i64,
    pub visibility: String,
    pub created_at: String,
    pub updated_at: String,
    pub completed_at: Option<String>,
    pub inbox_sort_order: i64,
    pub tags: Vec<String>,
    pub unscheduled: bool,
    pub recurring: bool,
    pub today_instance_id: Option<String>,
    pub today_state: Option<String>,
    pub today_fragment_count: i64,
    pub project: Option<ProjectRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeBlock {
    pub instance_id: String,
    pub fragment_count: usize,
    pub id: String,
    pub task_id: String,
    pub task_title: String,
    pub task_status: TaskStatus,
    pub kind: String,
    pub start_at: String,
    pub end_at: String,
    pub status: TimeBlockStatus,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    pub schedule_rule_id: Option<String>,
    pub rule_occurrence_at: Option<String>,
    pub rule_revision: Option<i64>,
    pub rule_managed: bool,
    pub split_group_id: Option<String>,
    pub split_merge_available: bool,
    pub split_merge_reason: Option<String>,
    pub project: Option<ProjectRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledTaskResult {
    pub task: Task,
    pub time_block: TimeBlock,
    pub schedule_rule: Option<ScheduleRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPreferences {
    pub default_duration_minutes: i64,
    pub default_time_block_kind: String,
    pub agent_llm_provider: String,
    pub agent_llm_enabled: bool,
    pub agent_llm_base_url: String,
    #[serde(skip)]
    pub agent_llm_api_key: String,
    pub agent_llm_api_key_configured: Option<bool>,
    pub agent_llm_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IcloudStatus {
    pub enabled: bool,
    pub available: bool,
    pub reason: Option<String>,
    pub remote_dir: Option<String>,
    pub state: String,
    pub last_synced_at: Option<String>,
    pub last_imported_at: Option<String>,
    pub last_error: Option<String>,
}

/// The observable state of the in-app background scheduling scan.
///
/// The scan used to swallow every failure, so Settings had nothing to show.

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPreview {
    pub file_name: String,
    pub modified_at: Option<String>,
    pub schema_version: i64,
    pub data_summary: BackupDataSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupDataSummary {
    pub task_count: i64,
    pub time_block_count: i64,
    pub schedule_rule_count: i64,
    pub tag_count: i64,
    pub project_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentIntent {
    pub date: Option<String>,
    pub window_start: Option<String>,
    pub window_end: Option<String>,
    pub duration_minutes: Option<i64>,
    pub kind: Option<String>,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTaskMatch {
    pub task_id: String,
    pub title: String,
    pub score: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRequestResult {
    pub intent: AgentIntent,
    pub candidates: Vec<AgentTaskMatch>,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub response_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call: Option<AgentToolCall>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_response: Option<AgentToolResponse>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentToolCall {
    pub name: String,
    pub arguments: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentToolResponse {
    pub kind: String,
    pub date: Option<String>,
    pub summary: Option<String>,
    pub items: Vec<TimeBlock>,
    pub duration_minutes: Option<i64>,
    pub slots: Vec<FreeSlot>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AgentProgressEvent {
    TextDelta { text: String },
    ToolStarted { name: String },
    ToolFinished { name: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAgentStatus {
    pub id: String,
    pub installed: bool,
    pub version: Option<String>,
    pub authenticated: Option<bool>,
    pub usable_in_timeweave: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRule {
    pub id: String,
    pub task_id: String,
    pub enabled: bool,
    /// Monday is bit 0 and Sunday is bit 6.
    pub weekdays: i64,
    pub start_time: String,
    pub end_time: String,
    pub start_date: String,
    pub end_date: Option<String>,
    pub mode: String,
    pub cadence: String,
    pub interval: i64,
    pub max_occurrences: Option<i64>,
    pub window_start: Option<String>,
    pub window_end: Option<String>,
    pub duration_minutes: Option<i64>,
    pub revision: i64,
    pub generated_until: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineItem {
    pub instance_id: String,
    pub instance_status: TaskStatus,
    pub id: String,
    pub task_id: String,
    pub task_title: String,
    pub kind: String,
    pub start_at: String,
    pub end_at: String,
    pub status: TimeBlockStatus,
    pub visibility: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailySummary {
    pub date: String,
    pub scheduled_item_count: i64,
    pub completed_item_count: i64,
    pub completion_rate: f64,
    pub scheduled_duration_minutes: i64,
    pub planned_focus_minutes: i64,
    pub planned_interruption_minutes: i64,
    pub longest_planned_focus_minutes: i64,
    pub timeline: Vec<TimelineItem>,
    pub insight: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeSlot {
    pub start_at: String,
    pub end_at: String,
    pub duration_minutes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletedTask {
    pub instance_id: String,
    pub task: Task,
    pub date: Option<String>,
    pub completed_at: String,
    pub fragment_id: Option<String>,
}
