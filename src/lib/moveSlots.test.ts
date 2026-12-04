import { expect, test } from "vitest";
import type { TimeBlock } from "../types";
import { moveSlotIsFree, recommendMoveSlots, shiftMoveEnd } from "./moveSlots";

const date = "2026-12-03";
const block = (id: string, start: string, end: string) =>
  ({ id, startAt: date + "T" + start, endAt: date + "T" + end, status: "planned" }) as TimeBlock;

test("ranks fitting gaps around overlapping blocks and excludes the moving block", () => {
  const moving = block("moving", "09:00", "10:30");
  const slots = recommendMoveSlots([
    moving, block("first", "08:30", "10:00"), block("overlap", "09:30", "11:00"),
  ], moving, date);
  expect(slots.map(({ start }) => start.slice(11))).toEqual(["07:00", "11:00"]);
});

test("detects a newly occupied recommendation and allows adjacent blocks", () => {
  const blocks = [block("other", "11:00", "12:00")];
  expect(moveSlotIsFree(blocks, "moving", date + "T10:00", date + "T11:00")).toBe(true);
  expect(moveSlotIsFree(blocks, "moving", date + "T10:00", date + "T11:01")).toBe(false);
});

test("preserves the day offset when shifting an overnight move", () => {
  expect(shiftMoveEnd(date + "T23:00", "2026-12-04T00:30", "2026-12-31"))
    .toBe("2027-01-01T00:30");
});
