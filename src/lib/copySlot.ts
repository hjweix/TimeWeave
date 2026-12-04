import type { TimeBlock } from "../types";
import { MINUTES_PER_DAY } from "./timeline";
import { addDays, durationMinutes, minutesOfDateTime } from "./time";

export interface CopySlot {
  date: string;
  startMinutes: number;
  endMinutes: number;
}

interface Interval {
  start: number;
  end: number;
}

function busyIntervals(
  blocks: TimeBlock[],
  date: string,
  source: TimeBlock,
): Interval[] {
  return blocks
    .filter((block) => block.startAt.slice(0, 10) === date)
    .filter((block) => block.id !== source.id)
    .filter((block) => !block.splitGroupId || block.splitGroupId !== source.splitGroupId)
    .map((block) => ({
      start: minutesOfDateTime(block.startAt),
      end: minutesOfDateTime(block.endAt),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.start - b.start);
}

function firstFreeStart(
  intervals: Interval[],
  desiredStart: number,
  duration: number,
): number | null {
  let candidate = Math.max(0, desiredStart);
  for (const interval of intervals) {
    if (candidate + duration <= interval.start) break;
    if (candidate < interval.end) candidate = interval.end;
  }
  return candidate + duration <= MINUTES_PER_DAY ? candidate : null;
}

/**
 * 找出复制任务的目标空档：当天原块结束之后的第一段足够长的空隙，
 * 当天排不下时顺延到之后几天，优先落在原开始时间。
 */
export function findCopySlot(
  blocks: TimeBlock[],
  source: TimeBlock,
  maxDaysAhead = 14,
): CopySlot | null {
  const duration = durationMinutes(source.startAt, source.endAt);
  if (duration <= 0) return null;
  const sourceDate = source.startAt.slice(0, 10);
  const sourceStart = minutesOfDateTime(source.startAt);
  const sourceEnd = minutesOfDateTime(source.endAt);

  for (let offset = 0; offset <= maxDaysAhead; offset += 1) {
    const date = addDays(sourceDate, offset);
    const desiredStart = offset === 0 ? sourceEnd : sourceStart;
    const start = firstFreeStart(busyIntervals(blocks, date, source), desiredStart, duration);
    if (start != null) {
      return { date, startMinutes: start, endMinutes: start + duration };
    }
  }
  return null;
}
