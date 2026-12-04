import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AgentEngineId,
  AgentIntent,
  AgentMessage,
  AgentOperationResult,
  AgentProgressEvent,
  AgentRequestResult,
  AgentScheduleChange,
  AgentScheduleProposal,
  AgentSession,
  AppPreferences,
  CompletedTask,
  BackupPreview,
  DailySummary,
  IcloudStatus,
  LocalAgentStatus,
  OperationHistoryEntry,
  Project,
  ReversibleAgentOperation,
  ScheduleRule,
  ScheduledTaskResult,
  Tag,
  Task,
  TaskStatus,
  TimeBlock,
  TimeBlockKind,
  UserScheduleAction,
} from "./types";

export interface CreateTaskInput {
  tags?: string[];
  title: string;
  markdownContent?: string;
  status?: TaskStatus;
  priority?: number;
  visibility?: "private" | "shareable";
  projectId?: string | null;
  projectName?: string | null;
}

export interface UpdateTaskInput {
  title?: string;
  markdownContent?: string;
  status?: TaskStatus;
  priority?: number;
  visibility?: "private" | "shareable";
}

export interface CreateTimeBlockInput {
  taskId: string;
  startAt: string;
  endAt: string;
  kind?: TimeBlockKind;
}

export interface CreateScheduledTaskInput extends CreateTaskInput {
  startAt: string;
  endAt: string;
  kind?: TimeBlockKind;
  recurrence?: {
    enabled: boolean;
    weekdays: number;
    startTime: string;
    endTime: string;
    startDate: string;
    endDate?: string | null;
    cadence?: "daily" | "weekly" | "monthly" | "yearly";
    interval?: number;
    maxOccurrences?: number | null;
  } | null;
  insertIntoBlockId?: string | null;
}

export interface ScheduleRuleInput {
  taskId: string;
  enabled: boolean;
  weekdays: number;
  startTime: string;
  endTime: string;
  startDate: string;
  endDate?: string | null;
  mode?: "fixed_slot";
  fromDate?: string;
  cadence?: "daily" | "weekly" | "monthly" | "yearly";
  interval?: number;
  maxOccurrences?: number | null;
  windowStart?: string | null;
  windowEnd?: string | null;
  durationMinutes?: number | null;
}

export const api = {
  listTasks: (status?: TaskStatus) =>
    invoke<Task[]>("list_tasks", { status: status ?? null }),
  listPlannedTasks: (date: string) => invoke<string[]>("list_planned_tasks", { date }),
  setPlannedTask: (taskId: string, date: string | null, expectedDate?: string) => invoke<void>("set_planned_task", { taskId, date, expectedDate: expectedDate ?? null }),
  getTask: (id: string) => invoke<Task | null>("get_task", { id }),
  createTask: (input: CreateTaskInput) =>
    invoke<Task>("create_task", { input }),
  updateTask: (id: string, input: UpdateTaskInput) =>
    invoke<Task>("update_task", { id, input }),
  setTaskCompleted: (id: string, completed: boolean) =>
    invoke<Task>("set_task_completed", { id, completed }),
  reorderInboxTasks: (taskIds: string[]) =>
    invoke<void>("reorder_inbox_tasks", { taskIds }),

  listCompletedTasks: () => invoke<CompletedTask[]>("list_completed_tasks"),
  restoreTaskInstance: (instanceId:string) => invoke<void>("restore_task_instance",{instanceId}),
  listTimeBlocks: () => invoke<TimeBlock[]>("list_time_blocks"),
  searchSchedule: (keyword: string, offset: number) => invoke<Array<Pick<TimeBlock, "id" | "taskTitle" | "startAt" | "endAt" | "status">>>("search_schedule", { keyword, offset }),
  getTimeBlocksForDay: (date: string) =>
    invoke<TimeBlock[]>("get_time_blocks_for_day", { date }),
  getTimeBlocksForRange: (startDate: string, endDate: string) =>
    invoke<TimeBlock[]>("get_time_blocks_for_range", { startDate, endDate }),
  createTimeBlock: (input: CreateTimeBlockInput) =>
    invoke<TimeBlock>("create_time_block", { input }),
  createScheduledTask: (input: CreateScheduledTaskInput) =>
    invoke<ScheduledTaskResult>("create_scheduled_task", { input }),
  updateTimeBlock: (
    id: string,
    input: { kind?: TimeBlockKind; status?: string },
  ) => invoke<TimeBlock>("update_time_block", { id, input }),
  insertTimeBlock: (
    targetBlockId: string,
    insertedBlockId: string,
    insertedStartAt: string,
    insertedEndAt: string,
  ) =>
    invoke<TimeBlock>("insert_time_block", {
      targetBlockId,
      insertedBlockId,
      insertedStartAt,
      insertedEndAt,
    }),
  mergeSplitGroup: (groupId: string) =>
    invoke<TimeBlock>("merge_split_group", { groupId }),

  listTags: () => invoke<Tag[]>("list_tags"),
  listProjects: () => invoke<Project[]>("list_projects"),
  setTaskTags: (taskId: string, tags: string[]) =>
    invoke<void>("set_task_tags", { input: { taskId, tags } }),
  setTaskProject: (taskId: string, projectId: string | null, projectName?: string) =>
    invoke<Task>("set_task_project", { input: { taskId, projectId, projectName: projectName ?? null } }),
  listTasksByDay: (date: string) =>
    invoke<Task[]>("list_tasks_by_day", { date }),
  getDailySummary: (date: string) =>
    invoke<DailySummary>("get_daily_summary", { date }),





  getDatabasePath: () => invoke<string>("get_database_path"),
  backupDatabase: () => invoke<string>("backup_database"),
  inspectBackup: (path: string) =>
    invoke<BackupPreview>("inspect_backup", { path }),
  restoreDatabase: (path: string) =>
    invoke<string>("restore_database", { path }),
  getIcloudStatus: () => invoke<IcloudStatus>("get_icloud_status"),

  setIcloudEnabled: (enabled: boolean) =>
    invoke<IcloudStatus>("set_icloud_enabled", { enabled }),
  syncNow: () => invoke<IcloudStatus>("sync_now"),
  getAppPreferences: () => invoke<AppPreferences>("get_app_preferences"),
  updateAppPreferences: (input: AppPreferences) =>
    invoke<AppPreferences>("update_app_preferences", { input }),
  getDockIconHidden: () => invoke<boolean>("get_dock_icon_hidden"),
  setDockIconHidden: (hidden: boolean) =>
    invoke<boolean>("set_dock_icon_hidden", { hidden }),
  setAgentApiKey: (apiKey: string) =>
    invoke<void>("set_agent_api_key", { apiKey }),
  clearAgentApiKey: () => invoke<void>("clear_agent_api_key"),
  testAgentConnection: () => invoke<void>("test_agent_connection"),
  getLocalAgentStatus: () =>
    invoke<LocalAgentStatus[]>("get_local_agent_status"),
  savePngFile: (path: string, base64Data: string) =>
    invoke<void>("save_png_file", { path, base64Data }),

  parseAgentIntent: (text: string) =>
    invoke<AgentIntent>("parse_agent_intent", { text }),
  parseAgentRequest: (
    text: string,
    sessionId: string | undefined,
    requestId: string,
    onProgress: (event: AgentProgressEvent) => void,
  ) => {
    const channel = new Channel<AgentProgressEvent>();
    channel.onmessage = onProgress;
    return invoke<AgentRequestResult>("parse_agent_request", {
      text,
      sessionId,
      requestId,
      onProgress: channel,
    });
  },
  cancelAgentRequest: (requestId: string) =>
    invoke<boolean>("cancel_agent_request", { requestId }),
  listAgentSessions: () => invoke<AgentSession[]>("list_agent_sessions"),
  createAgentSession: (engine: AgentEngineId) =>
    invoke<AgentSession>("create_agent_session", { engine }),
  listAgentMessages: (sessionId: string) =>
    invoke<AgentMessage[]>("list_agent_messages", { sessionId }),
  appendAgentMessage: (
    sessionId: string,
    role: AgentMessage["role"],
    content: string,
  ) =>
    invoke<AgentMessage>("append_agent_message", { sessionId, role, content }),
  deleteAgentSession: (sessionId: string) =>
    invoke<void>("delete_agent_session", { sessionId }),
  clearAgentHistory: () => invoke<void>("clear_agent_history"),
  listAgentTaskContentAccess: (sessionId: string) =>
    invoke<string[]>("list_agent_task_content_access", { sessionId }),
  setAgentTaskContentAccess: (
    sessionId: string,
    taskId: string,
    enabled: boolean,
  ) =>
    invoke<void>("set_agent_task_content_access", {
      sessionId,
      taskId,
      enabled,
    }),
  prepareAgentSchedule: (changes: AgentScheduleChange[]) =>
    invoke<AgentScheduleProposal>("prepare_agent_schedule", {
      input: { changes },
    }),
  applyAgentSchedule: (proposalId: string) =>
    invoke<AgentOperationResult>("apply_agent_schedule", { proposalId }),
  cancelAgentSchedule: (proposalId: string) =>
    invoke<void>("cancel_agent_schedule", { proposalId }),
  undoAgentSchedule: (operationId: string) =>
    invoke<AgentOperationResult>("undo_agent_schedule", { operationId }),
  listReversibleAgentSchedules: () =>
    invoke<ReversibleAgentOperation[]>("list_reversible_agent_schedules"),
  listOperationHistory: () =>
    invoke<OperationHistoryEntry[]>("list_operation_history"),
  applyUserScheduleAction: (input: UserScheduleAction) =>
    invoke<AgentOperationResult>("apply_user_schedule_action", { input }),
  undoUserScheduleAction: (operationId: string) =>
    invoke<AgentOperationResult>("undo_user_schedule_action", { operationId }),
  listScheduleRules: (taskId?: string) =>
    invoke<ScheduleRule[]>("list_schedule_rules", { taskId: taskId ?? null }),
  createScheduleRule: (input: ScheduleRuleInput, initialBlockId?: string) =>
    invoke<ScheduleRule>("create_schedule_rule", { input, initialBlockId }),
  updateScheduleRule: (id: string, input: ScheduleRuleInput) =>
    invoke<ScheduleRule>("update_schedule_rule", { id, input }),
  deleteScheduleRule: (id: string) =>
    invoke<void>("delete_schedule_rule", { id }),
};
