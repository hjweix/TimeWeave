import { describe, expect, it } from "vitest";
import type { TimeBlock } from "../types";
import { selectCarryover } from "./carryover";

function block(
  id: string,
  startAt: string,
  endAt: string,
  status: TimeBlock["status"] = "planned",
  taskStatus: TimeBlock["taskStatus"] = "pending",
): TimeBlock {
  return {
    id,
    taskId: `task-${id}`,
    taskTitle: id,
    taskStatus,
    kind: "focus",
    startAt,
    endAt,
    status,
    sortOrder: 0,
    createdAt: startAt,
    updatedAt: startAt,
    scheduleRuleId: null,
    ruleOccurrenceAt: null,
    ruleRevision: null,
    ruleManaged: false,
    splitGroupId: null,
    splitMergeAvailable: false,
    splitMergeReason: null,
  };
}

const today = "2026-08-17";

describe("selectCarryover", () => {
  it("includes only past planned blocks with unfinished tasks", () => {
    const blocks = [
      block("today", `${today}T09:00:00`, `${today}T10:00:00`),
      block("future", "2026-08-18T09:00:00", "2026-08-18T10:00:00"),
      block("yesterday", "2026-08-16T09:00:00", "2026-08-16T10:00:00"),
      block("older", "2026-08-15T14:00:00", "2026-08-15T15:00:00"),
    ];
    const result = selectCarryover(blocks, today);
    expect(result.totalCount).toBe(2);
    expect(result.groups.map((group) => group.date)).toEqual(["2026-08-16", "2026-08-15"]);
    expect(result.groups[0].items.map((item) => item.id)).toEqual(["yesterday"]);
  });

  it("excludes completed and cancelled blocks", () => {
    const blocks = [
      block("completed", "2026-08-16T09:00:00", "2026-08-16T10:00:00", "completed"),
      block("cancelled", "2026-08-16T10:00:00", "2026-08-16T11:00:00", "cancelled"),
    ];
    expect(selectCarryover(blocks, today).totalCount).toBe(0);
  });

  it("excludes blocks whose task is done", () => {
    const blocks = [
      block("doneTask", "2026-08-16T09:00:00", "2026-08-16T10:00:00", "planned", "completed"),
    ];
    expect(selectCarryover(blocks, today).totalCount).toBe(0);
  });

  it("sorts same-day items by start time and returns empty groups when none remain", () => {
    const blocks = [
      block("later", "2026-08-16T11:00:00", "2026-08-16T12:00:00"),
      block("earlier", "2026-08-16T09:00:00", "2026-08-16T10:00:00"),
    ];
    const result = selectCarryover(blocks, today);
    expect(result.groups[0].items.map((item) => item.id)).toEqual(["earlier", "later"]);
    expect(selectCarryover([], today)).toEqual({ groups: [], totalCount: 0 });
  });
});
