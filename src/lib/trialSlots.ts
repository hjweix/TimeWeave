import { MINUTES_PER_DAY } from "./timeline";
import type { TimeBlock } from "../types";
import { landscapeSegments } from "./timeLandscape";

type Interval = { start: number; end: number };

// Input includes every occupied fragment, even those hidden by the view filter.
export function freeWindows(from: number, busy: readonly Interval[]): Interval[] {
  const gaps: Interval[] = [];
  let cursor = from;
  for (const { start, end } of [...busy].sort((a, b) => a.start - b.start)) {
    if (start > cursor) gaps.push({ start: cursor, end: start });
    cursor = Math.max(cursor, end);
  }
  if (cursor < MINUTES_PER_DAY) gaps.push({ start: cursor, end: MINUTES_PER_DAY });
  return gaps;
}

export function firstFit(gaps: readonly Interval[], duration: number) {
  // The repository accepts same-day timestamps only. 24:00 is display-only.
  const gap = gaps.find(g => g.start + duration <= Math.min(g.end, MINUTES_PER_DAY - 1));
  if (!gap) return undefined;
  return { start: gap.start, end: gap.start + duration, remaining: gap.end - gap.start - duration };
}

export function movableToday(date: string, b: TimeBlock) {
  return b.status === "planned" && b.taskStatus === "pending" &&
    b.startAt.startsWith(date + "T") && b.endAt.startsWith(date + "T") &&
    !b.ruleManaged && !b.scheduleRuleId && !b.ruleOccurrenceAt &&
    !b.splitGroupId && (b.fragmentCount ?? 1) === 1;
}

export function planToday(date: string, from: number, blocks: TimeBlock[], selected: Set<string>) {
  const parts = landscapeSegments(date, blocks);
  const reserved = new Map(parts.map(p => [p.block.id, { start: p.start, end: p.end }]));
  return parts.filter(({ block }) => selected.has(block.id) && movableToday(date, block))
    .map(({ block, start, end }) => {
      // Keep every other original slot reserved until its replacement is known.
      reserved.delete(block.id);
      const fit = firstFit(freeWindows(from, [...reserved.values()]), end - start);
      reserved.set(block.id, fit ?? { start, end });
      return { block, start, end, fit };
    });
}
