import { describe, expect, it } from "vitest";
import type { TimeBlock } from "../types";
import { findCopySlot } from "./copySlot";

function block(
  id: string,
  startAt: string,
  endAt: string,
  extra: Partial<TimeBlock> = {},
): TimeBlock {
  return {
    id,
    taskId: `task-${id}`,
    taskTitle: `任务 ${id}`,
    taskStatus: "pending",
    kind: "focus",
    startAt,
    endAt,
    status: "planned",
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
    ...extra,
  };
}

describe("findCopySlot", () => {
  it("places the copy right after the source block", () => {
    const source = block("a", "2026-11-19T10:00", "2026-11-19T11:00");
    expect(findCopySlot([source], source)).toEqual({
      date: "2026-11-19",
      startMinutes: 660,
      endMinutes: 720,
    });
  });

  it("skips over busy blocks", () => {
    const source = block("a", "2026-11-19T10:00", "2026-11-19T11:00");
    const busy = block("b", "2026-11-19T11:00", "2026-11-19T12:30");
    expect(findCopySlot([source, busy], source)?.startMinutes).toBe(750);
  });

  it("moves to the next day when the rest of the day is full", () => {
    const source = block("a", "2026-11-19T10:00", "2026-11-19T11:00");
    const busy = block("b", "2026-11-19T11:00", "2026-11-19T23:59");
    const slot = findCopySlot([source, busy], source);
    expect(slot?.date).toBe("2026-11-20");
    expect(slot?.startMinutes).toBe(600);
  });

  it("ignores the fragments of the same split group", () => {
    const source = block("a", "2026-11-19T10:00", "2026-11-19T11:00", {
      splitGroupId: "g1",
    });
    const sibling = block("b", "2026-11-19T10:00", "2026-11-19T11:00", {
      splitGroupId: "g1",
    });
    expect(findCopySlot([source, sibling], source)?.startMinutes).toBe(660);
  });
});
