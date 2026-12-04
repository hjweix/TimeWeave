import type { TimeBlock } from "../types";
import { dateOfDateTime } from "./time";

export interface CarryoverGroup {
  date: string;
  items: TimeBlock[];
}

export interface CarryoverResult {
  groups: CarryoverGroup[];
  totalCount: number;
}

export function selectCarryover(
  blocks: TimeBlock[],
  todayStr: string,
): CarryoverResult {
  const eligible = blocks
    .filter((block) => {
      const blockDate = dateOfDateTime(block.startAt);
      return (
        blockDate < todayStr &&
        block.status === "planned" &&
        block.taskStatus !== "completed"
      );
    })
    .sort((a, b) =>
      a.startAt === b.startAt
        ? a.endAt.localeCompare(b.endAt)
        : a.startAt.localeCompare(b.startAt),
    );

  const byDate = new Map<string, TimeBlock[]>();
  for (const block of eligible) {
    const blockDate = dateOfDateTime(block.startAt);
    const list = byDate.get(blockDate) ?? [];
    list.push(block);
    byDate.set(blockDate, list);
  }

  const groups = Array.from(byDate.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, items]) => ({ date, items }));

  return {
    groups,
    totalCount: eligible.length,
  };
}
