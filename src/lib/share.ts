import type { DailySummary, TimelineItem } from "../types";
import { durationMinutes, formatClock, formatMinutes, minutesOfDateTime } from "./time";
import { clipToDay } from "./timeLandscape";

export type PrivacyMode = "full" | "blur" | "hidden";

export function landscapeCopy(summary: DailySummary, privacy: PrivacyMode) {
  const rows = privacy === "hidden" ? [] : summary.timeline.slice(0, 7).map(item => ({
    time: formatClock(item.startAt) + "–" + formatClock(item.endAt),
    title: privacyTitle(item, privacy).replace(/[\r\n]+/g, " "),
  }));
  return {
    date: summary.date,
    totals: `计划 ${formatMinutes(summary.scheduledDurationMinutes)}　·　完成 ${summary.completedItemCount} / ${summary.scheduledItemCount} 项`,
    rows,
    more: privacy === "hidden" ? 0 : summary.timeline.length - rows.length,
  };
}

/**
 * Renders the title of one timeline item for a share card.
 *
 * Visibility is a property of the task, not of the export. A `private` task
 * never shows its real title: even in `full` mode, which only means "show
 * everything for tasks that are allowed to be shared".
 */
export function privacyTitle(
  item: Pick<TimelineItem, "taskTitle" | "kind" | "visibility">,
  privacy: PrivacyMode,
): string {
  if (privacy === "hidden") return "▮▮▮▮▮▮▮▮";
  if (privacy === "blur") return kindLabel(item.kind);
  if (item.visibility !== "shareable") return kindLabel(item.kind);
  return item.taskTitle;
}

export function kindLabel(kind: string): string {
  switch (kind) {
    case "meeting":
      return "会议";
    case "interruption":
      return "临时打断";
    case "break":
      return "休息";
    case "routine":
      return "日常事务";
    default:
      return "深度工作";
  }
}

/** Derive the summary used by one share export without changing Daily Review data. */
export function summaryForShare(
  summary: DailySummary,
  selectedItemIds: readonly string[] | null | undefined,
): DailySummary {
  if (selectedItemIds == null) return summary;

  const selected = new Set(selectedItemIds);
  const timeline = summary.timeline.filter((item) => selected.has(item.id))
    .map(item => clipToDay(summary.date, item)).filter(item => item !== null);
  const instanceKey = (item: TimelineItem) => item.instanceId ?? item.id;
  const instances = new Set(timeline.map(instanceKey));
  const scheduledItemCount = instances.size;
  const completedItemCount = [...instances].filter((id) =>
    summary.timeline.filter((item) => instanceKey(item) === id)
      .every((item) => (item.instanceStatus ?? item.status) === "completed"),
  ).length;

  return {
    ...summary,
    insight: "",
    scheduledItemCount,
    completedItemCount,
    completionRate: scheduledItemCount ? (completedItemCount / scheduledItemCount) * 100 : 0,
    scheduledDurationMinutes: unionDuration(timeline),
    plannedFocusMinutes: timeline
      .filter((item) => item.kind === "focus")
      .reduce((total, item) => total + durationMinutes(item.startAt, item.endAt), 0),
    plannedInterruptionMinutes: timeline
      .filter((item) => item.kind === "interruption")
      .reduce((total, item) => total + durationMinutes(item.startAt, item.endAt), 0),
    longestPlannedFocusMinutes: timeline
      .filter((item) => item.kind === "focus")
      .reduce((longest, item) => Math.max(longest, durationMinutes(item.startAt, item.endAt)), 0),
    timeline,
  };
}

function unionDuration(items: TimelineItem[]): number {
  const ranges = items
    .map((item) => ({ start: minutesOfDateTime(item.startAt), end: minutesOfDateTime(item.endAt) }))
    .filter((range) => range.end > range.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (ranges.length === 0) return 0;

  let total = 0;
  let currentStart = ranges[0].start;
  let currentEnd = ranges[0].end;
  for (const range of ranges.slice(1)) {
    if (range.start <= currentEnd) {
      currentEnd = Math.max(currentEnd, range.end);
    } else {
      total += currentEnd - currentStart;
      currentStart = range.start;
      currentEnd = range.end;
    }
  }
  return total + currentEnd - currentStart;
}
