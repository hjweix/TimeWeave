import type { TimeBlock } from "../types";
import { durationMinutes, minutesOfDateTime } from "./time";

export const MINUTES_PER_DAY = 24 * 60;
export const PX_PER_MINUTE = 64 / 60;
export const SPACIOUS_PX_PER_MINUTE = 2.4;
export const SNAP_MINUTES = 5;
export const DRAG_SNAP_MINUTES = 30;
export const RESIZE_SNAP_MINUTES = 10;
export const LAST_VALID_MINUTE = MINUTES_PER_DAY - SNAP_MINUTES;
export const HOUR_HEIGHT = PX_PER_MINUTE * 60;
export const TIME_LABEL_WIDTH = 52;
export const EMPTY_GRID_DRAG_THRESHOLD_PX = 6;

export function canStartPointerDrag(button: number, isPrimary: boolean): boolean {
  return button === 0 && isPrimary;
}

export function topForTime(time: string, pixelsPerMinute = PX_PER_MINUTE): number {
  return minutesOfDateTime(time) * pixelsPerMinute;
}

export function heightForBlock(start: string, end: string, pixelsPerMinute = PX_PER_MINUTE): number {
  return durationMinutes(start, end) * pixelsPerMinute;
}

export function snapMinutes(minutes: number): number {
  return Math.max(0, Math.min(LAST_VALID_MINUTE, Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES));
}

export function minutesFromY(y: number, gridTop: number, pixelsPerMinute = PX_PER_MINUTE): number {
  const minutes = (y - gridTop) / pixelsPerMinute;
  return Math.max(0, Math.min(LAST_VALID_MINUTE, Math.round(minutes / DRAG_SNAP_MINUTES) * DRAG_SNAP_MINUTES));
}

export function hasExceededEmptyGridDragThreshold(startY: number, currentY: number): boolean {
  return Math.abs(currentY - startY) >= EMPTY_GRID_DRAG_THRESHOLD_PX;
}

export interface TimelineSelectionRange {
  startMinutes: number;
  endMinutes: number;
}

export function selectionRangeFromMinutes(
  anchorMinutes: number,
  currentMinutes: number,
): TimelineSelectionRange | null {
  if (anchorMinutes === currentMinutes) return null;
  return {
    startMinutes: Math.min(anchorMinutes, currentMinutes),
    endMinutes: Math.max(anchorMinutes, currentMinutes),
  };
}

export interface Lane {
  index: number;
  count: number;
}

export function sortBlocksChronologically(blocks: TimeBlock[]): TimeBlock[] {
  return [...blocks].sort(
    (a, b) =>
      minutesOfDateTime(a.startAt) - minutesOfDateTime(b.startAt) ||
      minutesOfDateTime(a.endAt) - minutesOfDateTime(b.endAt) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export function assignLanes(blocks: TimeBlock[]): Map<string, Lane> {
  const sorted = sortBlocksChronologically(blocks);
  const lanes = new Map<string, Lane>();
  let cluster: TimeBlock[] = [];
  let clusterEnd = -1;

  const assignCluster = (items: TimeBlock[]) => {
    const active: { end: number; lane: number }[] = [];
    const assigned: { id: string; lane: number }[] = [];
    let maxLaneCount = 0;

    for (const block of items) {
      const start = minutesOfDateTime(block.startAt);
      const end = minutesOfDateTime(block.endAt);
      while (active.length && active[0].end <= start) active.shift();
      const used = new Set(active.map((entry) => entry.lane));
      let lane = 0;
      while (used.has(lane)) lane += 1;
      active.push({ end, lane });
      active.sort((a, b) => a.end - b.end);
      assigned.push({ id: block.id, lane });
      maxLaneCount = Math.max(maxLaneCount, lane + 1);
    }

    for (const { id, lane } of assigned) {
      lanes.set(id, { index: lane, count: maxLaneCount });
    }
  };

  for (const block of sorted) {
    const start = minutesOfDateTime(block.startAt);
    const end = minutesOfDateTime(block.endAt);
    if (cluster.length && start >= clusterEnd) {
      assignCluster(cluster);
      cluster = [];
    }
    cluster.push(block);
    clusterEnd = Math.max(clusterEnd, end);
  }
  if (cluster.length) assignCluster(cluster);

  return lanes;
}
