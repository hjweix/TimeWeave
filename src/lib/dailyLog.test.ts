import { describe, expect, it } from "vitest";
import type { TimelineItem } from "../types";
import { dailyLogMarkdown } from "./dailyLog";

const item = (overrides: Partial<TimelineItem> = {}): TimelineItem => ({
  id: "one", taskId: "one", taskTitle: "默认安排", kind: "focus",
  startAt: "2026-12-03T09:00:00", endAt: "2026-12-03T10:00:00",
  status: "planned", instanceStatus: "pending", visibility: "private", ...overrides,
});

describe("dailyLogMarkdown", () => {
  it("sorts entries and escapes markdown table content", () => {
    const markdown = dailyLogMarkdown("2026-12-03", [
      item({ taskTitle: "晚间", startAt: "2026-12-03T11:00:00", status: "completed", instanceStatus: "completed" }),
      item({ taskTitle: "中文 | emoji 🐍\n第二行", startAt: "2026-12-03T08:30:00" }),
      item({ taskTitle: "取消", startAt: "2026-12-03T12:00:00", status: "cancelled", instanceStatus: "cancelled" }),
    ]);
    expect(markdown).toContain("# 每日工作日志｜2026年12月3日（星期四）");
    expect(markdown.indexOf("中文 \\| emoji 🐍 第二行")).toBeLessThan(markdown.indexOf("晚间"));
    expect(markdown).toContain("| 已完成 |");
    expect(markdown).toContain("| 已取消 |");
    expect(markdown).toContain("| 深度工作 |");
  });
  it("returns a valid header for an empty selection", () => {
    expect(dailyLogMarkdown("2026-12-03", [])).toContain("| --- | --- | --- | --- |");
  });
});
