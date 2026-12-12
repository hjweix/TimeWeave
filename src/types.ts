export type TaskStatus = "pending" | "completed" | "cancelled";
export type TimeBlockStatus = "planned" | "completed" | "cancelled";
export type TimeBlockKind =
  "focus" | "meeting" | "interruption" | "break" | "routine";
export type Visibility = "private" | "shareable";

export interface ProjectRef {
  id: string;
  name: string;
}

export interface Project {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  title: string;
  markdownContent: string;
  status: TaskStatus;
  priority: number;
  visibility: Visibility;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  inboxSortOrder: number;
  tags: string[];
  unscheduled?: boolean;
  recurring?: boolean;
  todayInstanceId?: string | null;
  todayState?: "pending" | "completed" | "cancelled" | null;
  todayFragmentCount?: number;
  project?: ProjectRef | null;
}

export interface TimeBlock {
  instanceId?:string;
  fragmentCount?:number;
  id: string;
  taskId: string;
  taskTitle: string;
  taskStatus: TaskStatus;
  kind: TimeBlockKind;
  startAt: string;
  endAt: string;
  status: TimeBlockStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  scheduleRuleId: string | null;
  ruleOccurrenceAt: string | null;
  ruleRevision: number | null;
  ruleManaged: boolean;
  splitGroupId: string | null;
  splitMergeAvailable: boolean;
  splitMergeReason: string | null;
  project?: ProjectRef | null;
}



export interface ScheduledTaskResult {
  task: Task;
  timeBlock: TimeBlock;
  scheduleRule: ScheduleRule | null;
}

export interface AppPreferences {
  defaultDurationMinutes: number;
  defaultTimeBlockKind: TimeBlockKind;
  agentLlmProvider: AgentLlmProvider;
  agentLlmEnabled: boolean;
  agentLlmBaseUrl: string;
  agentLlmApiKeyConfigured: boolean | null;
  agentLlmModel: string;
}

export type AgentLlmProvider =
  "openai" | "anthropic" | "ollama" | "claude-code" | "codex";

export type AgentEngineId =
  | "local-keyword"
  | "openai-compatible"
  | "anthropic"
  | "ollama"
  | "claude-code"
  | "codex";

export interface LocalAgentStatus {
  id: "claude" | "codex";
  installed: boolean;
  version: string | null;
  authenticated: boolean | null;
  usableInTimeweave: boolean;
}

export interface AgentSession {
  id: string;
  title: string;
  engine: AgentEngineId;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface AgentMessage {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

export interface IcloudStatus {
  enabled: boolean;
  available: boolean;
  reason: string | null;
  remoteDir: string | null;
  state: string;
  lastSyncedAt: string | null;
  lastImportedAt: string | null;
  lastError: string | null;
}



export interface BackupPreview {
  fileName: string;
  modifiedAt: string | null;
  schemaVersion: number;
  dataSummary: {
    taskCount: number;
    timeBlockCount: number;
    scheduleRuleCount: number;
    tagCount: number;
    projectCount: number;
  };
}

export interface ScheduleRule {
  id: string;
  taskId: string;
  enabled: boolean;
  weekdays: number;
  startTime: string;
  endTime: string;
  startDate: string;
  endDate: string | null;
  mode: "fixed_slot";
  cadence: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  maxOccurrences: number | null;
  windowStart: string | null;
  windowEnd: string | null;
  durationMinutes: number | null;
  revision: number;
  generatedUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string | null;
}

export interface TimelineItem {
  instanceId?: string;
  instanceStatus?: TaskStatus;
  id: string;
  taskId: string;
  taskTitle: string;
  kind: TimeBlockKind;
  startAt: string;
  endAt: string;
  status: TimeBlockStatus;
  visibility: Visibility;
}

export interface DailySummary {
  date: string;
  scheduledItemCount: number;
  completedItemCount: number;
  completionRate: number;
  scheduledDurationMinutes: number;
  plannedFocusMinutes: number;
  plannedInterruptionMinutes: number;
  longestPlannedFocusMinutes: number;
  timeline: TimelineItem[];
  insight: string;
}

export interface FreeSlot {
  startAt: string;
  endAt: string;
  durationMinutes: number;
}



export interface AgentIntent {
  date: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  durationMinutes: number | null;
  kind: "focus" | "meeting" | "interruption" | "break" | "routine" | null;
  summary: string;
}

export interface AgentTaskMatch {
  taskId: string;
  title: string;
  score: number;
}

export interface AgentRequestResult {
  intent: AgentIntent;
  candidates: AgentTaskMatch[];
  source: "llm" | "local";
  responseText?: string;
  toolCall?: { name: string; arguments: Record<string, unknown> };
  toolResponse?: {
    kind: "schedule" | "freeSlots" | "proposal";
    date?: string | null;
    summary?: string | null;
    items: TimeBlock[];
    durationMinutes?: number | null;
    slots: FreeSlot[];
  };
}

export type AgentProgressEvent =
  | { type: "textDelta"; text: string }
  | { type: "toolStarted"; name: string }
  | { type: "toolFinished"; name: string };

export type AgentScheduleChange =
  | {
      type: "create";
      taskId: string;
      taskTitle?: string | null;
      blockId: string;
      startAt: string;
      endAt: string;
      kind: TimeBlockKind;
    }
  | { type: "move"; blockId: string; newStart: string; newEnd: string }
  | { type: "resize"; blockId: string; newEnd: string }
  | { type: "delete"; blockId: string };

export type UserScheduleAction =
  | {type:"delete_occurrence";instanceId:string;scope:"this"|"future"}
  | { type: "create"; taskId: string; startAt: string; endAt: string; kind: TimeBlockKind }
  | { type: "create_planned"; taskId: string; startAt: string; endAt: string; kind: TimeBlockKind; requireFree?: boolean; acceptAnyPlanned?: boolean }
  | { type: "insert"; targetBlockId: string; insertedBlockId: string; insertedStartAt: string; insertedEndAt: string }
  | { type: "move"; blockId: string; newStart: string; newEnd: string }
  | { type: "resize"; blockId: string; newEnd: string }
  | { type: "complete"; blockId: string; status: "planned" | "completed" }
  | { type: "delete"; blockId: string }
  | { type: "delete_task"; taskId: string };

export interface AgentScheduleProposal {
  id: string;
  changes: AgentScheduleChange[];
  createdAt: string;
}

export interface AgentOperationResult {
  id: string;
  status: "applied" | "undone";
  changedCount: number;
}

export interface ReversibleAgentOperation {
  id: string;
  changes: AgentScheduleChange[];
  appliedAt: string;
}

export interface OperationHistoryEntry {
  id: string;
  source: "agent" | "user_action";
  summary: string;
  appliedAt: string;
  reversible: boolean;
}

export interface CompletedTask {instanceId:string;task:Task;date:string|null;completedAt:string;fragmentId:string|null}
