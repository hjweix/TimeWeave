import type { TimeBlock } from "../types";

/**
 * Collects the calendar days that already carry scheduled work.
 *
 * Cancelled blocks and break blocks do not count as work. A block that runs
 * past midnight marks both of the days it touches, so the user can see that
 * the following morning is not free.
 */
export function busyDatesFromBlocks(blocks: TimeBlock[]): string[] {
  const dates = new Set<string>();
  for (const block of blocks) {
    if (block.status === "cancelled" || block.kind === "break") continue;
    const start = block.startAt.slice(0, 10);
    const end = block.endAt.slice(0, 10);
    dates.add(start);
    if (end !== start) dates.add(end);
  }
  return [...dates].sort();
}
