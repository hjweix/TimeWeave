import type { TimelineItem } from "../types";
import { kindLabel, type landscapeCopy } from "./share";

export function landscapeMarkdown(copy: ReturnType<typeof landscapeCopy>): string {
  return [`# 一日一画｜${copy.date}`, "", copy.totals, "",
    ...copy.rows.map(row => `- ${row.time}　${row.title.replace(/[\\`*_{}[\]()<>!|]/g, "\\$&")}`),
    ...(copy.more ? [`另有 ${copy.more} 段安排`] : []),
  ].join("\n");
}

export function dailyLogMarkdown(date: string, items: readonly TimelineItem[]): string {
  const parsedDate = new Date(`${date}T12:00:00`);
  const weekday = ["日", "一", "二", "三", "四", "五", "六"][parsedDate.getDay()];
  const title = `# 每日工作日志｜${parsedDate.getFullYear()}年${parsedDate.getMonth() + 1}月${parsedDate.getDate()}日（星期${weekday}）`;
  const rows = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.startAt.localeCompare(b.item.startAt) || a.index - b.index)
    .map(({ item }) => {
      const taskTitle = item.taskTitle.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
      const status = item.status === "cancelled"
        ? "已取消"
        : item.instanceStatus === "completed" || (!item.instanceStatus && item.status === "completed")
          ? "已完成"
          : "未完成";
      return `| ${item.startAt.slice(11, 16)}–${item.endAt.slice(11, 16)} | ${taskTitle} | ${kindLabel(item.kind)} | ${status} |`;
    });
  return [title, "", "| 时间 | 安排 | 类型 | 状态 |", "| --- | --- | --- | --- |", ...rows].join("\n");
}
