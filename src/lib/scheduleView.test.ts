import { describe, expect, it } from "vitest";
import type { Task, TimeBlock } from "../types";
import { DEFAULT_SCHEDULE_FILTER, selectScheduleBlocks } from "./scheduleView";

const task = (id: string, priority: number, _unusedDate: string | null, tags: string[] = []) =>
  ({ id, title:id, priority, tags, status:"pending", markdownContent:"",visibility:"private",createdAt:"",updatedAt:"",completedAt:null,inboxSortOrder:0 }) as Task;
const block = (id: string, taskId: string, startAt: string, endAt: string, status: TimeBlock["status"] = "planned") =>
  ({ id, taskId, startAt, endAt, status }) as TimeBlock;
const now = new Date("2026-08-16T12:00:00");
const tasks = [task("a", 1, null, ["工作"]), task("b", 3, "2026-08-17T09:00:00")];
const blocks = [
  block("b", "a", "2026-08-16T09:00:00", "2026-08-16T10:00:00"),
  block("a", "a", "2026-08-16T09:00:00", "2026-08-16T10:00:00", "completed"),
  block("c", "b", "2026-08-16T10:00:00", "2026-08-16T11:00:00"),
  block("d", "missing", "2026-08-16T11:00:00", "2026-08-16T12:00:00", "cancelled"),
];

describe("schedule view selection", () => {
  it("sorts each block stably without mutating the input", () => {
    expect(selectScheduleBlocks(blocks, tasks, DEFAULT_SCHEDULE_FILTER, "time", now).map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
    expect(blocks.map((item) => item.id)).toEqual(["b", "a", "c", "d"]);
  });
  it("filters block completion, overdue and tags independently", () => {
    expect(selectScheduleBlocks(blocks, tasks, { completion: "planned", overdueOnly: true, tag: "工作" }, "time", now).map((item) => item.id)).toEqual(["b"]);
    expect(selectScheduleBlocks(blocks, tasks, { completion: "completed", overdueOnly: false, tag: null }, "time", now).map((item) => item.id)).toEqual(["a"]);
    expect(selectScheduleBlocks(blocks, tasks, { completion: "all", overdueOnly: false, tag: "不存在" }, "time", now)).toEqual([]);
  });
  it("puts known priorities ahead of missing tasks", () => {
    expect(selectScheduleBlocks(blocks, tasks, DEFAULT_SCHEDULE_FILTER, "priority", now).map((item) => item.id)).toEqual(["c", "a", "b", "d"]);
    expect(selectScheduleBlocks(blocks, tasks, DEFAULT_SCHEDULE_FILTER, "time", now).map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("uses the complete local datetime when judging overdue across midnight", () => {
    const overnight = block("x", "a", "2026-08-15T23:30:00", "2026-08-16T00:15:00");
    expect(selectScheduleBlocks([overnight], tasks, { ...DEFAULT_SCHEDULE_FILTER, overdueOnly: true }, "time", new Date("2026-08-16T00:10:00"))).toHaveLength(0);
    expect(selectScheduleBlocks([overnight], tasks, { ...DEFAULT_SCHEDULE_FILTER, overdueOnly: true }, "time", new Date("2026-08-16T00:20:00"))).toHaveLength(1);
  });
  it("keeps same-task occurrences separate in time order", () => {
    const entries = [
      block("late", "a", "2026-11-01T03:30:00", "2026-11-01T04:00:00"),
      block("early", "a", "2026-11-01T01:30:00", "2026-11-01T02:00:00"),
      block("time", "b", "2026-11-01T04:00:00", "2026-11-01T04:30:00"),
    ];
    expect(selectScheduleBlocks(entries, tasks, DEFAULT_SCHEDULE_FILTER, "time", new Date(2026, 10, 1, 2, 30)).map((item) => item.id)).toEqual(["early", "late", "time"]);
    expect(entries.map((item) => item.id)).toEqual(["late", "early", "time"]);
  });
});
