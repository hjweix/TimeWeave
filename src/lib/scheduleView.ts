import type { Task, TimeBlock } from "../types";
import { overdueMinutes } from "./dateTime";

export type ScheduleFilter = {
  completion: "all" | "planned" | "completed";
  overdueOnly: boolean;
  tag: string | null;
};
export type ScheduleSort = "time" | "priority";

export const DEFAULT_SCHEDULE_FILTER: ScheduleFilter = {
  completion: "all",
  overdueOnly: false,
  tag: null,
};

export function selectScheduleBlocks(
  blocks: readonly TimeBlock[],
  tasks: readonly Task[],
  filter: ScheduleFilter,
  sort: ScheduleSort,
  now: Date,
): TimeBlock[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const timeOrder = (a: TimeBlock, b: TimeBlock) =>
    a.startAt.localeCompare(b.startAt) || a.endAt.localeCompare(b.endAt) || a.id.localeCompare(b.id);
  return blocks.filter((block) => {
    const task = byId.get(block.taskId);
    if (filter.completion !== "all" && block.status !== filter.completion) return false;
    if (filter.overdueOnly && (block.status !== "planned" || overdueMinutes(block.endAt, now) === 0)) return false;
    if (filter.tag && !task?.tags.includes(filter.tag)) return false;
    return true;
  }).sort((a, b) => {
    const left = byId.get(a.taskId);
    const right = byId.get(b.taskId);
    if (sort === "priority") {
      if (!left || !right) return left ? -1 : right ? 1 : timeOrder(a, b);
      return right.priority - left.priority || timeOrder(a, b);
    }
    return timeOrder(a, b);
  });
}
