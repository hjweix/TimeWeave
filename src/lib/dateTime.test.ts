import { describe, expect, it } from "vitest";
import {
  durationPresets,
  allowedMinutesForHour,
  formatOverdueDuration,
  hourOptions,
  isPresetDuration,
  minutesFromClock,
  normalizeDuration,
  overdueMinutes,
} from "./dateTime";

describe("dateTime helpers", () => {
  it("converts clock strings to minutes", () => {
    expect(minutesFromClock("09:05")).toBe(545);
    expect(minutesFromClock("23:55")).toBe(1435);
  });

  it("filters hour options by bounds", () => {
    expect(hourOptions("09:30", "17:00")).toContain("09");
    expect(hourOptions("09:30", "17:00")).toContain("17");
    expect(hourOptions("09:30", "17:00")).not.toContain("08");
    expect(hourOptions("09:30", "17:00")).not.toContain("18");
  });

  it("computes allowed minutes for a specific hour", () => {
    expect(allowedMinutesForHour(9, "09:15", "09:25")).toEqual([15, 20, 25]);
    expect(allowedMinutesForHour(8, "09:15", "09:25")).toEqual([]);
    expect(allowedMinutesForHour(10, "09:15", "09:25")).toEqual([]);
    expect(allowedMinutesForHour(9)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
  });

  it("keeps fixed duration presets", () => {
    expect(durationPresets()).toEqual([15, 30, 45, 60, 90, 120]);
    expect(isPresetDuration(15)).toBe(true);
    expect(isPresetDuration(60)).toBe(true);
    expect(isPresetDuration(35)).toBe(false);
  });

  it("normalizes custom durations", () => {
    expect(normalizeDuration(35)).toBe(35);
    expect(normalizeDuration(5)).toBe(5);
    expect(normalizeDuration(0)).toBeNull();
    expect(normalizeDuration(3)).toBeNull();
    expect(normalizeDuration(37)).toBeNull();
  });

  it("computes overdue minutes relative to the planned end", () => {
    expect(overdueMinutes("2026-08-16T10:00:00", new Date("2026-08-16T10:00:00"))).toBe(0);
    expect(overdueMinutes("2026-08-16T10:00:00", new Date("2026-08-16T09:59:00"))).toBe(0);
    expect(overdueMinutes("2026-08-16T10:00:00", new Date("2026-08-16T10:00:30"))).toBe(1);
    expect(overdueMinutes("2026-08-16T10:00:00", new Date("2026-08-16T10:35:00"))).toBe(35);
    expect(overdueMinutes("2026-08-16T10:00:00", new Date("2026-08-16T11:05:00"))).toBe(65);
  });

  it("formats overdue durations", () => {
    expect(formatOverdueDuration(1)).toBe("1 分钟");
    expect(formatOverdueDuration(35)).toBe("35 分钟");
    expect(formatOverdueDuration(60)).toBe("1 小时");
    expect(formatOverdueDuration(65)).toBe("1 小时 5 分");
    expect(formatOverdueDuration(0)).toBe("1 分钟");
  });

});
