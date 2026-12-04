import { describe, expect, it } from "vitest";
import type { AgentIntent, AppPreferences, Task, TaskStatus, TimeBlock, TimeBlockKind } from "../types";
import {
  AGENT_ACTIONS,
  agentSourceLabel,
  formatAgentIntentChips,
  selectTodayScheduled,
  selectUnscheduledTasks,
} from "./agent";

const base: AppPreferences = {
  defaultDurationMinutes: 60,
  defaultTimeBlockKind: "focus",
  agentLlmProvider: "ollama",
  agentLlmEnabled: true,
  agentLlmBaseUrl: "http://localhost:11434/v1",
  agentLlmApiKeyConfigured: null,
  agentLlmModel: "qwen3.5:0.8b",
};

describe("agentSourceLabel", () => {
  it("falls back to local rules when disabled or missing", () => {
    expect(agentSourceLabel(null)).toBe("本地规则");
    expect(agentSourceLabel({ ...base, agentLlmEnabled: false })).toBe("本地规则");
  });

  it("labels the Ollama provider as a local model", () => {
    expect(agentSourceLabel(base)).toBe("本地模型");
    expect(
      agentSourceLabel({ ...base, agentLlmBaseUrl: "http://127.0.0.1:1234/v1" }),
    ).toBe("本地模型");
  });

  it("labels OpenAI-compatible and Anthropic providers as remote models", () => {
    expect(
      agentSourceLabel({
        ...base,
        agentLlmProvider: "openai",
        agentLlmBaseUrl: "https://api.example.com/v1",
      }),
    ).toBe("远程模型");
    expect(
      agentSourceLabel({
        ...base,
        agentLlmProvider: "anthropic",
        agentLlmBaseUrl: "",
      }),
    ).toBe("远程模型");
  });

  it("falls back to the local/remote heuristic when the provider field is missing", () => {
    const legacy = { ...base } as Partial<AppPreferences> & Omit<AppPreferences, "agentLlmProvider">;
    delete (legacy as { agentLlmProvider?: unknown }).agentLlmProvider;
    expect(agentSourceLabel(legacy as AppPreferences)).toBe("本地模型");
    expect(
      agentSourceLabel({
        ...legacy,
        agentLlmBaseUrl: "https://api.example.com/v1",
      } as AppPreferences),
    ).toBe("远程模型");
  });
});

describe("formatAgentIntentChips", () => {
  const fullIntent: AgentIntent = {
    date: "2026-08-18",
    windowStart: "09:00",
    windowEnd: "12:00",
    durationMinutes: 90,
    kind: "meeting",
    summary: "已解析",
  };

  it("renders every populated constraint as a chip", () => {
    const chips = formatAgentIntentChips(fullIntent, "2026-08-17");
    expect(chips.map((chip) => chip.id)).toEqual(["date", "window", "duration", "kind"]);
    expect(chips[0].label).toBe("8月18日 明天");
    expect(chips[1].label).toBe("09:00–12:00");
    expect(chips[2].label).toBe("90 分钟");
    expect(chips[3].label).toBe("会议");
  });

  it("labels relative dates and omits missing constraints", () => {
    const chips = formatAgentIntentChips(
      { ...fullIntent, date: "2026-08-17", windowStart: null, windowEnd: null, durationMinutes: null, kind: null },
      "2026-08-17",
    );
    expect(chips).toEqual([{ id: "date", label: "8月17日 今天" }]);
  });

  it("shows day-after-tomorrow and plain dates", () => {
    const chips = formatAgentIntentChips({ ...fullIntent, date: "2026-08-19" }, "2026-08-17");
    expect(chips[0].label).toBe("8月19日 后天");
    const older = formatAgentIntentChips({ ...fullIntent, date: "2026-08-01" }, "2026-08-17");
    expect(older[0].label).toBe("8月1日");
  });

  it("handles one-sided windows", () => {
    const startOnly = formatAgentIntentChips(
      { ...fullIntent, windowStart: "18:00", windowEnd: null },
      "2026-08-17",
    );
    expect(startOnly.some((chip) => chip.label === "18:00 起")).toBe(true);
    const endOnly = formatAgentIntentChips(
      { ...fullIntent, windowStart: null, windowEnd: "10:00" },
      "2026-08-17",
    );
    expect(endOnly.some((chip) => chip.label === "10:00 前")).toBe(true);
  });

  it("maps all kinds to Chinese labels", () => {
    for (const [kind, label] of [
      ["focus", "专注"],
      ["meeting", "会议"],
      ["interruption", "中断"],
      ["break", "休息"],
      ["routine", "日常"],
    ] as const) {
      const chips = formatAgentIntentChips({ ...fullIntent, kind });
      expect(chips.some((chip) => chip.label === label)).toBe(true);
    }
  });

  it("returns an empty list for an empty intent", () => {
    expect(
      formatAgentIntentChips({
        date: null,
        windowStart: null,
        windowEnd: null,
        durationMinutes: null,
        kind: null,
        summary: "",
      }),
    ).toEqual([]);
  });
});

describe("agent action selectors", () => {
  function task(id: string, title: string, status: TaskStatus = "pending"): Task {
    return {
      id,
      title,
      markdownContent: "",
      status,
      priority: 0,
      visibility: "private",
      createdAt: "2026-08-16T09:00:00",
      updatedAt: "2026-08-16T09:00:00",
      completedAt: null,
      inboxSortOrder: 0,
      tags: [],
    };
  }

  function block(
    taskId: string,
    startAt: string,
    endAt: string,
    status: TimeBlock["status"] = "planned",
    kind: TimeBlockKind = "focus",
  ): TimeBlock {
    return {
      id: `b-${taskId}-${startAt}`,
      taskId,
      taskTitle: taskId,
      taskStatus: "pending",
      kind,
      startAt,
      endAt,
      status,
      sortOrder: 0,
      createdAt: "2026-08-16T09:00:00",
      updatedAt: "2026-08-16T09:00:00",
      scheduleRuleId: null,
      ruleOccurrenceAt: null,
      ruleRevision: null,
      ruleManaged: false,
      splitGroupId: null,
      splitMergeAvailable: false,
      splitMergeReason: null,
    };
  }

  it("lists open tasks without any non-cancelled time block", () => {
    const tasks = [
      task("t1", "写产品方案"),
      task("t2", "买咖啡"),
      task("t3", "已完成", "completed"),
      task("t4", "已取消", "cancelled"),
    ];
    const blocks = [
      block("t1", "2026-08-16T09:00:00", "2026-08-16T10:00:00"),
      block("t2", "2026-08-16T09:00:00", "2026-08-16T10:00:00", "cancelled"),
    ];
    const result = selectUnscheduledTasks(tasks, blocks);
    expect(result.map((item) => item.taskId)).toEqual(["t2"]);
  });

  it("describes an unscheduled task without an estimate", () => {
    const tasks = [task("t1", "写产品方案")];
    const result = selectUnscheduledTasks(tasks, []);
    expect(result[0].info).toBe("未安排时间");
  });

  it("returns each scheduled block independently and sorts by start time", () => {
    const tasks = [task("t1", "写产品方案")];
    const blocks = [
      block("t1", "2026-08-16T11:00:00", "2026-08-16T12:00:00"),
      block("t1", "2026-08-16T09:00:00", "2026-08-16T10:30:00"),
      block("t1", "2026-08-15T09:00:00", "2026-08-15T10:00:00"),
      block("t1", "2026-08-16T14:00:00", "2026-08-16T15:00:00", "cancelled"),
    ];
    const result = selectTodayScheduled(tasks, blocks, "2026-08-16");
    expect(result).toHaveLength(2);
    expect(result.map((item) => item.info)).toEqual(["09:00–10:30", "11:00–12:00"]);
    expect(result.every((item) => item.timeBlockId)).toBe(true);
  });

  it("ignores blocks outside today", () => {
    const tasks = [task("t1", "写产品方案"), task("t2", "买咖啡")];
    const blocks = [
      block("t1", "2026-08-15T09:00:00", "2026-08-15T10:00:00"),
    ];
    expect(selectTodayScheduled(tasks, blocks, "2026-08-16")).toEqual([]);
  });

  it("exposes read and schedule actions without direct writes", () => {
    expect(AGENT_ACTIONS.map((action) => action.id)).toEqual([
      "unscheduled",
      "today",
      "carryover",
      "schedule",
    ]);
  });
});
