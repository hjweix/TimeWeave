import type { TimeBlock } from "../types";
import { dateOfDateTime, minutesOfDateTime } from "./time";
import { assignLanes, MINUTES_PER_DAY, sortBlocksChronologically } from "./timeline";

// Snap the overview to whole three-hour intervals. A minimum half-day keeps
// a single short appointment from filling the whole chart.
export function landscapeWindow(parts: readonly {start: number; end: number}[], now?: number) {
  const step = 180;
  const minSpan = 4 * step;
  let start = MINUTES_PER_DAY;
  let end = 0;
  for (const part of parts) {
    start = Math.min(start, part.start);
    end = Math.max(end, part.end);
  }
  if (!parts.length) {
    start = 0;
    end = MINUTES_PER_DAY;
  } else {
    start = Math.max(0, Math.floor((Math.min(start, now ?? start) - 60) / step) * step);
    end = Math.min(MINUTES_PER_DAY, Math.ceil((Math.max(end, now ?? end) + 60) / step) * step);
    if (end - start < minSpan) {
      const centered = Math.round((start + end - minSpan) / (2 * step)) * step;
      start = Math.max(0, Math.min(centered, MINUTES_PER_DAY - minSpan));
      end = start + minSpan;
    }
  }
  const interval = end - start === MINUTES_PER_DAY ? 240 : step;
  const ticks = Array.from({length: (end - start) / interval + 1}, (_, i) => start + i * interval);
  return {start, end, ticks};
}

// These day-local coordinates (including 24:00) are for layout only.
// Keep the original fragment for details, identity and all user actions.
export function dayLayoutBlock(date: string, block: TimeBlock): TimeBlock | null {
  if (block.status === "cancelled" || block.taskStatus === "cancelled") return null;
  return clipToDay(date, block);
}

export function clipToDay<T extends { startAt: string; endAt: string }>(date: string, block: T): T | null {
  const from = dateOfDateTime(block.startAt);
  const to = dateOfDateTime(block.endAt);
  if (from > date || to < date) return null;
  const startAt = from < date ? date + "T00:00:00" : block.startAt;
  const endAt = to > date ? date + "T24:00:00" : block.endAt;
  if (minutesOfDateTime(startAt) >= minutesOfDateTime(endAt)) return null;
  return from === to ? block : { ...block, startAt, endAt };
}

export function hillContours(start: number, end: number, frameStart = -Infinity, frameEnd = Infinity) {
  const duration = end - start;
  const height = Math.min(44, 15 + duration * 0.22);
  const width = Math.max(42, duration * 0.62 + 30);
  const crest = (start + end) / 2;
  // Compress only the slope that would be clipped by the edge of the view.
  const left = Math.min(width, (crest - frameStart) / 1.8);
  const right = Math.min(width, (frameEnd - crest) / 1.8);
  return Array.from({ length: 18 }, (_, i) => {
    const t = i / 18;
    const y = 47 - height * (1 - t);
    const x = crest + Math.min(duration, left, right) * (t * 0.72 - 0.27);
    return `M${crest - left * 1.8} 47 C${crest - left * .68} 47 ${x - Math.min(left, right) * .52} ${y} ${x} ${y} S${crest + right * .72} 47 ${crest + right * 1.8} 47`;
  });
}

export function landscapeSegments(date: string, blocks: readonly TimeBlock[]) {
  const source = new Map(blocks.map(block => [block.id, block]));
  const layout = [...source.values()].map(block => dayLayoutBlock(date, block))
    .filter((block): block is TimeBlock => block !== null);
  const lanes = assignLanes(layout);
  return sortBlocksChronologically(layout).map(block => ({
    block: source.get(block.id)!,
    start: minutesOfDateTime(block.startAt),
    end: minutesOfDateTime(block.endAt),
    lane: lanes.get(block.id)!,
  }));
}
