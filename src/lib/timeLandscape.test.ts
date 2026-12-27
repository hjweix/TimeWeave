import { describe, expect, it } from "vitest";
import type { TimeBlock } from "../types";
import { landscapeSegments, landscapeWindow } from "./timeLandscape";

const date = "2026-12-25";
function block(id: string, start: string, end: string, overrides: Partial<TimeBlock> = {}): TimeBlock {
  return {
    id, instanceId: "i1", taskId: "t1", taskTitle: "访谈", kind: "focus",
    startAt: date + "T" + start + ":00", endAt: date + "T" + end + ":00",
    status: "planned", taskStatus: "pending", createdAt: "", updatedAt: "", sortOrder: 0,
    scheduleRuleId: null, ruleOccurrenceAt: null, ruleRevision: null, ruleManaged: false,
    splitGroupId: null, splitMergeAvailable: false, splitMergeReason: null, ...overrides,
  };
}

describe("time landscape", () => {
  it("frames the visible day and includes the current time even outside the schedule", () => {
    const parts = [{start: 495, end: 540}, {start: 1140, end: 1190}];
    expect(landscapeWindow(parts, 585)).toMatchObject({start: 360, end: 1260});
    expect(landscapeWindow(parts, 0).start).toBe(0);
    expect(landscapeWindow(parts, 1439).end).toBe(1440);
    expect(landscapeWindow([], 585)).toMatchObject({start: 0, end: 1440});
    expect(landscapeWindow([{start: 0, end: 1440}])).toMatchObject({start: 0, end: 1440});
    for (const start of [0, 540, 720, 1435]) {
      const range = landscapeWindow([{start, end: start + 5}]);
      expect(range.start).toBeLessThanOrEqual(start);
      expect(range.end).toBeGreaterThanOrEqual(start + 5);
      expect(range.end - range.start).toBeGreaterThanOrEqual(720);
      expect(range.ticks[0]).toBe(range.start);
      expect(range.ticks[range.ticks.length - 1]).toBe(range.end);
    }
  });
  it("clips both ends of an overnight block without mutating stored times", () => {
    const night = block("a", "23:40", "00:20", { endAt: "2026-12-26T00:20:00" });
    expect(landscapeSegments(date, [night])).toMatchObject([{ start: 1420, end: 1440 }]);
    expect(landscapeSegments("2026-12-26", [night])).toMatchObject([{ start: 0, end: 20 }]);
    expect(night.endAt).toBe("2026-12-26T00:20:00");
  });
  it("keeps all-day coverage, excluding adjacent midnight and cancelled blocks", () => {
    const full = block("a", "00:00", "00:00", { endAt: "2026-12-26T00:00:00" });
    expect(landscapeSegments(date, [full])).toMatchObject([{ start: 0, end: 1440 }]);
    expect(landscapeSegments("2026-12-26", [full])).toEqual([]);
    expect(landscapeSegments(date, [block("b", "09:00", "10:00", { status: "cancelled" }),
      block("c", "08:00", "08:15", { taskStatus: "cancelled" })])).toEqual([]);
  });
  it("keeps split, recurring and coincident fragments independently addressable", () => {
    const a = block("a", "09:00", "09:15", { status: "completed", splitGroupId: "s" });
    const b = block("b", "10:00", "10:45", { splitGroupId: "s" });
    const c = block("c", "10:00", "10:45", { instanceId: "i2", scheduleRuleId: "r", kind: "meeting" });
    const parts = landscapeSegments(date, [c, b, a]);
    expect(parts.map(p => p.block)).toEqual([a, b, c]);
    expect(parts.map(p => p.lane.index)).toEqual([0, 0, 1]);
    expect(landscapeSegments(date, [c])).toMatchObject([{ block: c, lane: { index: 0, count: 1 } }]);
    expect(landscapeSegments(date, [])).toEqual([]);
  });
});
