import { describe, expect, it } from "vitest";
import type { DailySummary, TimelineItem } from "../types";
import { landscapeCopy, privacyTitle, summaryForShare } from "./share";
import { landscapeMarkdown } from "./dailyLog";

function item(id: string, startAt: string, endAt: string, kind: TimelineItem["kind"] = "focus", status: TimelineItem["status"] = "planned"): TimelineItem {
  return { id, taskId: id, taskTitle: id, kind, startAt, endAt, status, visibility: "private" };
}

const summary: DailySummary = {
  date: "2026-08-16",
  scheduledItemCount: 4,
  completedItemCount: 1,
  completionRate: 25,
  scheduledDurationMinutes: 180,
  plannedFocusMinutes: 150,
  plannedInterruptionMinutes: 30,
  longestPlannedFocusMinutes: 90,
  timeline: [
    item("a", "2026-08-16T09:00:00", "2026-08-16T10:30:00", "focus", "completed"),
    item("b", "2026-08-16T10:00:00", "2026-08-16T10:30:00", "interruption"),
    item("c", "2026-08-16T14:00:00", "2026-08-16T15:00:00"),
    item("d", "2026-08-16T16:00:00", "2026-08-16T17:00:00", "routine"),
  ],
  insight: "原始摘要",
};

describe("summaryForShare", () => {
  it("clips a crossing fragment on both sides of a month boundary without counting midnight twice", () => {
    const timeline = [item("night", "2026-08-31T23:45:00", "2026-09-01T00:30:00"),
      item("late", "2026-08-31T23:30:00", "2026-09-01T00:00:00")];
    const day = (date: string) => summaryForShare({ ...summary, date, timeline }, ["night", "late"]);
    expect(day("2026-08-31").scheduledDurationMinutes).toBe(30);
    expect(day("2026-09-01").plannedFocusMinutes).toBe(30);
    expect(day("2026-09-01").scheduledItemCount).toBe(1);
    expect(timeline[0].startAt).toBe("2026-08-31T23:45:00");
  });

  it("separates recurring instances and limits night exports to public fields", () => {
    const timeline = summary.timeline.map((entry, i) => ({ ...entry, taskId: "repeat",
      instanceId: entry.id, taskTitle: "敏感标题" + i, projectName: "项目名", description: "私密正文" }));
    const selected = summaryForShare({ ...summary, timeline }, ["a", "c"]);
    expect(selected.scheduledItemCount).toBe(2);
    expect(selected.completedItemCount).toBe(1);
    for (const mode of ["hidden", "blur", "full"] as const) {
      const md = landscapeMarkdown(landscapeCopy(selected, mode));
      expect(md).not.toMatch(/敏感标题|项目名|私密正文|原始摘要|16:00/);
      if (mode === "hidden") expect(md).not.toMatch(/深度工作|09:00|14:00/);
      else expect(md).toContain("深度工作");
    }
  });

  it("counts split instances once and does not complete a partially selected instance", () => {
    const split: DailySummary = { ...summary, timeline: [
      { ...summary.timeline[0], instanceId: "one", instanceStatus: "pending", status: "completed" },
      { ...summary.timeline[2], instanceId: "one", instanceStatus: "pending", status: "planned" },
    ] };
    expect(summaryForShare(split, ["a"]).completedItemCount).toBe(0);
    expect(summaryForShare(split, ["a", "c"]).scheduledItemCount).toBe(1);
    const finished: DailySummary = { ...split, timeline: split.timeline.map((item) => ({ ...item, instanceStatus: "completed", status: "completed" })) };
    expect(summaryForShare(finished, ["a", "c"]).completedItemCount).toBe(1);
  });
  it("keeps the original summary when no temporary filter is provided", () => {
    expect(summaryForShare(summary, null)).toBe(summary);
  });

  it("recomputes metrics from selected time blocks, including overlaps", () => {
    const filtered = summaryForShare(summary, ["a", "b"]);
    expect(filtered.timeline.map((item) => item.id)).toEqual(["a", "b"]);
    expect(filtered.scheduledItemCount).toBe(2);
    expect(filtered.completedItemCount).toBe(1);
    expect(filtered.completionRate).toBe(50);
    expect(filtered.scheduledDurationMinutes).toBe(90);
    expect(filtered.plannedFocusMinutes).toBe(90);
    expect(filtered.plannedInterruptionMinutes).toBe(30);
    expect(filtered.longestPlannedFocusMinutes).toBe(90);
  });

  it("supports an empty selection without changing the original data", () => {
    const filtered = summaryForShare(summary, []);
    expect(filtered.timeline).toEqual([]);
    expect(filtered.scheduledItemCount).toBe(0);
    expect(filtered.completionRate).toBe(0);
    expect(filtered.scheduledDurationMinutes).toBe(0);
    expect(summary.timeline).toHaveLength(4);
  });

  it("shows the real task title in full mode only for shareable tasks", () => {
    const privateItem = { taskTitle: "临时会议", kind: "meeting" as const, visibility: "private" as const };
    const shareableItem = { taskTitle: "写产品方案", kind: "focus" as const, visibility: "shareable" as const };
    // A private task never leaks its title, not even in full mode.
    expect(privacyTitle(privateItem, "full")).toBe("会议");
    expect(privacyTitle(shareableItem, "full")).toBe("写产品方案");
  });

  it("hides titles in blur and hidden modes for every task", () => {
    const item = { taskTitle: "临时会议", kind: "meeting" as const, visibility: "private" as const };
    expect(privacyTitle(item, "blur")).toBe("会议");
    expect(privacyTitle(item, "hidden")).toBe("▮▮▮▮▮▮▮▮");

    const shareable = { taskTitle: "写产品方案", kind: "focus" as const, visibility: "shareable" as const };
    expect(privacyTitle(shareable, "blur")).toBe("深度工作");
    expect(privacyTitle(shareable, "hidden")).toBe("▮▮▮▮▮▮▮▮");
  });
});
