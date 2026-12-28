import type { TimeBlock } from "../types";
import { dateOfDateTime, minutesOfDateTime } from "./time";
import { dayLayoutBlock } from "./timeLandscape";
import { movableToday } from "./trialSlots";
import { LAST_VALID_MINUTE } from "./timeline";

export type Interval = { start: number; end: number };

/** `same` keeps the original clock time. `fit` looks for a free slot. */
export type TomorrowMode = "same" | "fit";

export type TomorrowRange = { start: number; end: number };

export type TomorrowReason =
  | "idle"
  | "keep"
  | "moved"
  | "conflict"
  | "no-room"
  | "not-eligible";

export interface TomorrowSource {
  instanceId: string;
  title: string;
  fragments: TimeBlock[];
  /** A plain, single, pending fragment that can be placed in a free slot. */
  movable: boolean;
}

export interface TomorrowPlan {
  source: TomorrowSource;
  reason: TomorrowReason;
  /** Proposed slots on the target day, in minutes from its midnight. */
  targets: Interval[];
  /** The block already on the target day that collides with the plan. */
  conflict?: TimeBlock;
  note?: string;
}

export const MORNING_RANGE: TomorrowRange = { start: 9 * 60, end: 12 * 60 };
export const DAYTIME_RANGE: TomorrowRange = { start: 9 * 60, end: 18 * 60 };

function overlaps(a: Interval, b: Interval) {
  return a.start < b.end && b.start < a.end;
}

/** Groups today's blocks into the instances the review lists. */
export function collectTomorrowSources(
  blocks: readonly TimeBlock[],
  sourceDate: string,
): TomorrowSource[] {
  const groups = new Map<string, TimeBlock[]>();
  for (const block of blocks) {
    if (block.status !== "planned" || block.taskStatus !== "pending") continue;
    if (dateOfDateTime(block.startAt) !== sourceDate) continue;
    const key = block.instanceId ?? block.taskId;
    const list = groups.get(key);
    if (list) list.push(block);
    else groups.set(key, [block]);
  }
  const order = (a: TimeBlock, b: TimeBlock) =>
    a.startAt.localeCompare(b.startAt) || a.endAt.localeCompare(b.endAt) || a.id.localeCompare(b.id);
  return [...groups.entries()]
    .map(([instanceId, fragments]) => ({
      instanceId,
      title: fragments[0].taskTitle,
      fragments: [...fragments].sort(order),
      movable: fragments.length === 1 && movableToday(sourceDate, fragments[0]),
    }))
    // A stable order keeps the plan the same no matter how the day was read.
    .sort((a, b) => order(a.fragments[0], b.fragments[0]) || a.instanceId.localeCompare(b.instanceId));
}

function layoutOn(date: string, blocks: readonly TimeBlock[]) {
  const layout: { block: TimeBlock; interval: Interval }[] = [];
  for (const block of blocks) {
    const part = dayLayoutBlock(date, block);
    if (!part) continue;
    layout.push({
      block,
      interval: {
        start: minutesOfDateTime(part.startAt),
        end: minutesOfDateTime(part.endAt),
      },
    });
  }
  return layout;
}

/** Every minute the target day is taken, including hidden, done and repeated work. */
export function occupiedOn(date: string, blocks: readonly TimeBlock[]): Interval[] {
  return layoutOn(date, blocks).map((entry) => entry.interval);
}

export interface TomorrowOccupancy {
  id: string;
  title: string;
  kind: TimeBlock["kind"];
  start: number;
  end: number;
}

/** The readable form of the target day's occupancy. */
export function occupiedEntries(date: string, blocks: readonly TimeBlock[]): TomorrowOccupancy[] {
  return layoutOn(date, blocks)
    .map((entry) => ({
      id: entry.block.id,
      title: entry.block.taskTitle,
      kind: entry.block.kind,
      start: entry.interval.start,
      end: entry.interval.end,
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

function clampRange(range: TomorrowRange): TomorrowRange {
  const start = Math.max(0, Math.min(range.start, LAST_VALID_MINUTE));
  const end = Math.max(start, Math.min(range.end, LAST_VALID_MINUTE));
  return { start, end };
}

function earliestFit(
  reserved: readonly Interval[],
  range: TomorrowRange,
  duration: number,
): Interval | undefined {
  const candidates = new Set<number>([range.start]);
  for (const slot of reserved) {
    if (slot.end > range.start && slot.end < range.end) candidates.add(slot.end);
  }
  for (const start of [...candidates].sort((a, b) => a - b)) {
    const end = start + duration;
    if (end > range.end || end > LAST_VALID_MINUTE) continue;
    const slot = { start, end };
    if (reserved.some((other) => overlaps(slot, other))) continue;
    return slot;
  }
  return undefined;
}

function spansMidnight(block: TimeBlock) {
  return minutesOfDateTime(block.endAt) <= minutesOfDateTime(block.startAt);
}

export function planTomorrow(options: {
  sources: readonly TomorrowSource[];
  targetDate: string;
  targetBlocks: readonly TimeBlock[];
  selected: ReadonlySet<string>;
  range: TomorrowRange;
  mode: TomorrowMode;
}): TomorrowPlan[] {
  const { sources, targetDate, targetBlocks, selected, mode } = options;
  const range = clampRange(options.range);
  const layout = layoutOn(targetDate, targetBlocks);
  const taken = layout.map((entry) => entry.interval);
  const plans: TomorrowPlan[] = [];

  if (mode === "same") {
    const proposed: Interval[] = [];
    for (const source of sources) {
      if (!selected.has(source.instanceId)) {
        plans.push({ source, reason: "idle", targets: [] });
        continue;
      }
      if (source.fragments.some(spansMidnight)) {
        plans.push({
          source,
          reason: "not-eligible",
          targets: [],
          note: "跨日安排无法顺延，保持原位",
        });
        continue;
      }
      const targets = source.fragments.map((fragment) => ({
        start: minutesOfDateTime(fragment.startAt),
        end: minutesOfDateTime(fragment.endAt),
      }));
      const conflict = layout.find((entry) => targets.some((target) => overlaps(target, entry.interval)))?.block;
      const selfClash = proposed.some((slot) => targets.some((target) => overlaps(target, slot)));
      proposed.push(...targets);
      plans.push({
        source,
        reason: conflict || selfClash ? "conflict" : "keep",
        targets,
        conflict,
        note: conflict
          ? "与明日已有安排重叠"
          : selfClash
            ? "与本次顺延的其他安排重叠"
            : undefined,
      });
    }
    return plans;
  }

  const eligible = sources.filter(
    (source) => selected.has(source.instanceId) && source.movable,
  );
  const reserved = [...taken];
  const placed = new Map<string, Interval>();

  // Original slots win first, so a workable plan is not pushed around.
  for (const source of eligible) {
    const fragment = source.fragments[0];
    const slot = {
      start: minutesOfDateTime(fragment.startAt),
      end: minutesOfDateTime(fragment.endAt),
    };
    if (slot.start < range.start || slot.end > range.end) continue;
    if (reserved.some((other) => overlaps(slot, other))) continue;
    placed.set(source.instanceId, slot);
    reserved.push(slot);
  }

  for (const source of eligible) {
    if (placed.has(source.instanceId)) continue;
    const fragment = source.fragments[0];
    const duration = minutesOfDateTime(fragment.endAt) - minutesOfDateTime(fragment.startAt);
    const slot = earliestFit(reserved, range, duration);
    if (!slot) continue;
    placed.set(source.instanceId, slot);
    reserved.push(slot);
  }

  for (const source of sources) {
    if (!selected.has(source.instanceId)) {
      plans.push({ source, reason: "idle", targets: [] });
      continue;
    }
    if (!source.movable) {
      plans.push({
        source,
        reason: "not-eligible",
        targets: [],
        note: "重复或切分的安排保持原位",
      });
      continue;
    }
    const slot = placed.get(source.instanceId);
    if (!slot) {
      plans.push({
        source,
        reason: "no-room",
        targets: [],
        note: "范围内没有足够的连续空档",
      });
      continue;
    }
    const fragment = source.fragments[0];
    const original = {
      start: minutesOfDateTime(fragment.startAt),
      end: minutesOfDateTime(fragment.endAt),
    };
    plans.push({
      source,
      reason: slot.start === original.start ? "keep" : "moved",
      targets: [slot],
      note: slot.start === original.start ? "保留原时段" : "已调整时段",
    });
  }
  return plans;
}

export function summarizeTomorrow(plans: readonly TomorrowPlan[]) {
  const moving = plans.filter(
    (plan) => plan.reason === "keep" || plan.reason === "moved" || plan.reason === "conflict",
  ).length;
  const conflicts = plans.filter((plan) => plan.reason === "conflict").length;
  const staying = plans.filter(
    (plan) => plan.reason === "no-room" || plan.reason === "not-eligible",
  ).length;
  return { moving, conflicts, staying };
}

export function targetDateTime(date: string, minutes: number) {
  const clamped = Math.max(0, Math.min(minutes, LAST_VALID_MINUTE));
  const hours = Math.floor(clamped / 60);
  const rest = clamped % 60;
  const padded = `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  return `${date}T${padded}:00`;
}

/** Compares two move sets so a re-read can confirm the plan still holds. */
export function sameMoves(
  first: readonly { type: string; blockId?: string; newStart?: string; newEnd?: string }[],
  second: readonly { type: string; blockId?: string; newStart?: string; newEnd?: string }[],
) {
  const key = (change: { type: string; blockId?: string; newStart?: string; newEnd?: string }) =>
    `${change.type}:${change.blockId ?? ""}:${change.newStart ?? ""}:${change.newEnd ?? ""}`;
  const left = new Set(first.map(key));
  const right = new Set(second.map(key));
  return left.size === right.size && [...left].every((entry) => right.has(entry));
}
