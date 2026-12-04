import type { TimeBlock } from "../types";
import { addDays } from "./time";

const MINUTE = 60_000;
const stamp = (value: string) => Date.parse(value + "Z");
const field = (value: number) => new Date(value).toISOString().slice(0, 16);

export function shiftMoveEnd(start: string, end: string, date: string) {
  return field(stamp(end) + stamp(date + "T00:00") - stamp(start.slice(0, 10) + "T00:00"));
}

export function moveSlotIsFree(blocks: TimeBlock[], id: string, start: string, end: string) {
  return blocks.every((block) => block.id === id || block.status === "cancelled"
    || stamp(block.endAt) <= stamp(start) || stamp(block.startAt) >= stamp(end));
}

export function recommendMoveSlots(blocks: TimeBlock[], moving: TimeBlock, date: string) {
  const dayStart = stamp(date + "T00:00");
  const dayEnd = stamp(addDays(date, 1) + "T00:00");
  const duration = Math.ceil((stamp(moving.endAt) - stamp(moving.startAt)) / MINUTE) * MINUTE;
  const preferred = stamp(date + moving.startAt.slice(10, 16));
  if (!(duration > 0 && duration <= dayEnd - dayStart)) return [];

  const occupied = blocks
    .filter((block) => block.id !== moving.id && block.status !== "cancelled")
    .map((block) => ({
      start: Math.max(dayStart, Math.floor(stamp(block.startAt) / MINUTE) * MINUTE),
      end: Math.min(dayEnd, Math.ceil(stamp(block.endAt) / MINUTE) * MINUTE),
    }))
    .filter(({ start, end }) => start < end)
    .sort((a, b) => a.start - b.start);
  const starts: number[] = [];
  let cursor = dayStart;
  for (const interval of [...occupied, { start: dayEnd, end: dayEnd }]) {
    if (interval.start - cursor >= duration) {
      const candidate = Math.max(cursor, Math.min(preferred, interval.start - duration));
      if (candidate !== stamp(moving.startAt)) starts.push(candidate);
      else if (candidate + MINUTE <= interval.start - duration) starts.push(candidate + MINUTE);
      else if (candidate - MINUTE >= cursor) starts.push(candidate - MINUTE);
    }
    cursor = Math.max(cursor, interval.end);
  }
  return starts.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || a - b)
    .slice(0, 3).map((start) => ({ start: field(start), end: field(start + duration) }));
}
