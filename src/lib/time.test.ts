import { describe, expect, it } from "vitest";
import type { TimeBlock } from "../types";
import { durationMinutes, formatDateHeading, minutesOfDateTime, normalizeClockInput, normalizeDateInput, normalizeDateTimeInput } from "./time";
import {
  assignLanes,
  canStartPointerDrag,
  EMPTY_GRID_DRAG_THRESHOLD_PX,
  hasExceededEmptyGridDragThreshold,
  heightForBlock,
  HOUR_HEIGHT,
  PX_PER_MINUTE,
  selectionRangeFromMinutes,
  sortBlocksChronologically,
  topForTime,
  DRAG_SNAP_MINUTES,
  minutesFromY,
} from "./timeline";

function block(id: string, startAt: string, endAt: string): TimeBlock {
  return {
    id,
    taskId: id,
    taskTitle: id,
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
  };
}

describe("local timeline time helpers", () => {
  it("reads the time component rather than the date component", () => {
    expect(HOUR_HEIGHT).toBe(64);
    expect(topForTime("2026-08-15T09:00:00")).toBe(9 * 64);
    expect(minutesOfDateTime("2026-08-15T14:30:00")).toBe(14 * 60 + 30);
    expect(durationMinutes("2026-08-15T09:00:00", "2026-08-15T10:30:00")).toBe(90);
    expect(heightForBlock("2026-08-15T09:00:00", "2026-08-15T10:30:00")).toBe(
      90 * PX_PER_MINUTE,
    );
  });

  it("keeps the grid drag selection on thirty-minute increments", () => {
    expect(DRAG_SNAP_MINUTES).toBe(30);
    expect(minutesFromY(14 * PX_PER_MINUTE, 0)).toBe(0);
    expect(minutesFromY(16 * PX_PER_MINUTE, 0)).toBe(30);
  });

  it("only starts drag interactions from the primary left pointer", () => {
    expect(canStartPointerDrag(0, true)).toBe(true);
    expect(canStartPointerDrag(1, true)).toBe(false);
    expect(canStartPointerDrag(2, true)).toBe(false);
    expect(canStartPointerDrag(0, false)).toBe(false);
  });

  it("turns a 5-minute snapped drag in either direction into a chronological selection", () => {
    expect(hasExceededEmptyGridDragThreshold(100, 100 + EMPTY_GRID_DRAG_THRESHOLD_PX - 1)).toBe(false);
    expect(hasExceededEmptyGridDragThreshold(100, 100 - EMPTY_GRID_DRAG_THRESHOLD_PX)).toBe(true);
    expect(selectionRangeFromMinutes(540, 575)).toEqual({ startMinutes: 540, endMinutes: 575 });
    expect(selectionRangeFromMinutes(575, 540)).toEqual({ startMinutes: 540, endMinutes: 575 });
    expect(selectionRangeFromMinutes(540, 540)).toBeNull();
  });

  it("normalizes shared 24-hour time input without accepting ambiguous values", () => {
    expect(normalizeClockInput("9:05")).toBe("09:05");
    expect(normalizeClockInput("15:30")).toBe("15:30");
    expect(normalizeClockInput("24:00")).toBeNull();
    expect(normalizeClockInput("3:7 PM")).toBeNull();
  });

  it("validates shared date and date-time text inputs", () => {
    expect(normalizeDateInput("2026-02-28")).toBe("2026-02-28");
    expect(normalizeDateInput("2026-02-30")).toBeNull();
    expect(normalizeDateTimeInput("2026-08-16 15:30")).toBe("2026-08-16T15:30");
    expect(normalizeDateTimeInput("2026-08-16T24:00")).toBeNull();
  });

  it("formats date headings in Simplified Chinese without shifting the local day", () => {
    expect(formatDateHeading("2026-08-16")).toBe("8月16日周日");
    expect(formatDateHeading("2024-02-29")).toBe("2月29日周四");
  });

  it("keeps non-overlapping blocks in one lane", () => {
    const lanes = assignLanes([
      block("a", "2026-08-15T09:00:00", "2026-08-15T10:00:00"),
      block("b", "2026-08-15T11:00:00", "2026-08-15T12:00:00"),
    ]);
    expect(lanes.get("a")).toEqual({ index: 0, count: 1 });
    expect(lanes.get("b")).toEqual({ index: 0, count: 1 });
  });

  it("limits lane splitting to each connected overlap cluster", () => {
    const lanes = assignLanes([
      block("morning", "2026-08-15T09:00:00", "2026-08-15T10:00:00"),
      block("overlap-a", "2026-08-15T14:00:00", "2026-08-15T16:00:00"),
      block("overlap-b", "2026-08-15T15:00:00", "2026-08-15T16:30:00"),
      block("evening", "2026-08-15T18:00:00", "2026-08-15T19:00:00"),
    ]);

    expect(lanes.get("morning")).toEqual({ index: 0, count: 1 });
    expect(lanes.get("overlap-a")).toEqual({ index: 0, count: 2 });
    expect(lanes.get("overlap-b")).toEqual({ index: 1, count: 2 });
    expect(lanes.get("evening")).toEqual({ index: 0, count: 1 });
  });

  it("sorts schedule blocks by start, end, then stable id without mutating input", () => {
    const blocks = [
      block("late", "2026-08-15T15:00:00", "2026-08-15T16:00:00"),
      block("same-start-long", "2026-08-15T09:00:00", "2026-08-15T10:00:00"),
      block("earlier", "2026-08-15T08:00:00", "2026-08-15T08:30:00"),
      block("same-start-tie-b", "2026-08-15T09:00:00", "2026-08-15T09:30:00"),
      block("same-start-tie-a", "2026-08-15T09:00:00", "2026-08-15T09:30:00"),
    ];

    expect(sortBlocksChronologically(blocks).map((item) => item.id)).toEqual([
      "earlier",
      "same-start-tie-a",
      "same-start-tie-b",
      "same-start-long",
      "late",
    ]);
    expect(blocks.map((item) => item.id)).toEqual([
      "late",
      "same-start-long",
      "earlier",
      "same-start-tie-b",
      "same-start-tie-a",
    ]);
  });
});
