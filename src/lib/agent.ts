import type {
  AgentIntent,
  AppPreferences,
  FreeSlot,
  Task,
  TimeBlock,
  TimeBlockKind,
} from "../types";

const KIND_LABELS: Record<TimeBlockKind, string> = {
  focus: "专注",
  meeting: "会议",
  interruption: "中断",
  break: "休息",
  routine: "日常",
};

export interface AgentIntentChip {
  id: string;
  label: string;
}

export type AgentActionKind =
  | "unscheduled"
  | "today"
  | "carryover"
  | "schedule";

export interface AgentAction {
  id: string;
  label: string;
  /** The compact label used by the Agent panel quick actions. */
  shortLabel: string;
  kind: AgentActionKind;
}

export const AGENT_ACTIONS: AgentAction[] = [
  { id: "unscheduled", label: "查看未安排任务", shortLabel: "未安排", kind: "unscheduled" },
  { id: "today", label: "看看今天有什么安排", shortLabel: "今天安排", kind: "today" },
  { id: "carryover", label: "看看遗留事项", shortLabel: "遗留事项", kind: "carryover" },
  { id: "schedule", label: "安排某个任务", shortLabel: "安排任务", kind: "schedule" },
];

export interface AgentActionItem {
  taskId: string;
  title: string;
  info: string;
  timeBlockId?: string;
  freeSlot?: FreeSlot;
  requestedDurationMinutes?: number;
}

function isTaskOpen(task: Task): boolean {
  return task.status !== "completed" && task.status !== "cancelled";
}

export function selectUnscheduledTasks(
  tasks: Task[],
  blocks: TimeBlock[],
): AgentActionItem[] {
  const scheduledTaskIds = new Set(
    blocks
      .filter((block) => block.status !== "cancelled")
      .map((block) => block.taskId),
  );
  return tasks
    .filter((task) => isTaskOpen(task) && !scheduledTaskIds.has(task.id))
    .map((task) => ({
      taskId: task.id,
      title: task.title,
      info: "未安排时间",
    }));
}

export function selectTodayScheduled(
  tasks: Task[],
  blocks: TimeBlock[],
  todayStr: string,
): AgentActionItem[] {
  const todayBlocks = blocks
    .filter((block) => block.startAt.startsWith(todayStr) && block.status !== "cancelled")
    .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.endAt.localeCompare(b.endAt));
  return todayBlocks.map((block) => ({
    taskId: block.taskId,
    title: tasks.find((task) => task.id === block.taskId)?.title ?? block.taskTitle,
    info: `${block.startAt.slice(11, 16)}–${block.endAt.slice(11, 16)}`,
    timeBlockId: block.id,
  }));
}

function formatDateChip(date: string, today: string): string {
  const parts = date.split("-");
  if (parts.length !== 3) return date;
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const base = `${month}月${day}日`;
  if (!today) return base;
  const diff = Math.round(
    (Date.parse(`${date}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 86_400_000,
  );
  if (diff === 0) return `${base} 今天`;
  if (diff === 1) return `${base} 明天`;
  if (diff === 2) return `${base} 后天`;
  return base;
}

function localDateString(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

export function formatAgentIntentChips(intent: AgentIntent, today?: string): AgentIntentChip[] {
  const chips: AgentIntentChip[] = [];
  const todayStr = today ?? localDateString();
  if (intent.date) chips.push({ id: "date", label: formatDateChip(intent.date, todayStr) });
  if (intent.windowStart && intent.windowEnd) {
    chips.push({ id: "window", label: `${intent.windowStart}–${intent.windowEnd}` });
  } else if (intent.windowStart) {
    chips.push({ id: "window", label: `${intent.windowStart} 起` });
  } else if (intent.windowEnd) {
    chips.push({ id: "window", label: `${intent.windowEnd} 前` });
  }
  if (intent.durationMinutes != null) {
    chips.push({ id: "duration", label: `${intent.durationMinutes} 分钟` });
  }
  if (intent.kind) chips.push({ id: "kind", label: KIND_LABELS[intent.kind] });
  return chips;
}

export function agentSourceLabel(preferences: AppPreferences | null | undefined): string {
  if (!preferences?.agentLlmEnabled) return "本地规则";
  const base = preferences.agentLlmBaseUrl ?? "";
  const provider =
    preferences.agentLlmProvider ??
    (base.includes("localhost") || base.includes("127.0.0.1") ? "ollama" : "openai");
  if (provider === "ollama") return "本地模型";
  if (provider === "claude-code") return "Claude Code 本机 Agent";
  if (provider === "codex") return "Codex 本机 Agent";
  return "远程模型";
}
