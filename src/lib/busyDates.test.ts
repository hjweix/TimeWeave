import { describe, expect, it } from "vitest";
import { busyDatesFromBlocks } from "./busyDates";
import type { TimeBlock } from "../types";

function block(overrides: Partial<TimeBlock>): TimeBlock {
  return {
    id: "b1",
    taskId: "t1",
    taskTitle: "任务",
    taskStatus: "pending",
    kind: "focus",
    startAt: "2026-08-16T09:00:00",
    endAt: "2026-08-16T10:00:00",
    status: "planned",
    sortOrder: 0,
    createdAt: "2026-08-01T00:00:00",
    updatedAt: "2026-08-01T00:00:00",
    scheduleRuleId: null,
    ruleOccurrenceAt: null,
    ruleRevision: null,
    ruleManaged: false,
    splitGroupId: null,
    splitMergeAvailable: false,
    splitMergeReason: null,
    ...overrides,
  };
}

describe("busyDatesFromBlocks", () => {
  it("marks the day that carries a block", () => {
    expect(busyDatesFromBlocks([block({})])).toEqual(["2026-08-16"]);
  });

  it("marks both days of a block that runs past midnight", () => {
    expect(
      busyDatesFromBlocks([
        block({ startAt: "2026-08-16T23:00:00", endAt: "2026-08-17T01:00:00" }),
      ]),
    ).toEqual(["2026-08-16", "2026-08-17"]);
  });

  it("ignores cancelled blocks and breaks", () => {
    expect(
      busyDatesFromBlocks([
        block({ status: "cancelled" }),
        block({ id: "b2", kind: "break" }),
      ]),
    ).toEqual([]);
  });

  it("deduplicates days that hold several blocks", () => {
    expect(
      busyDatesFromBlocks([
        block({}),
        block({ id: "b2", startAt: "2026-08-16T14:00:00", endAt: "2026-08-16T15:00:00" }),
        block({ id: "b3", startAt: "2026-08-17T09:00:00", endAt: "2026-08-17T10:00:00" }),
      ]),
    ).toEqual(["2026-08-16", "2026-08-17"]);
  });
});
