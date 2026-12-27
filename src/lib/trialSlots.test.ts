import { expect, it } from "vitest";
import { freeWindows, firstFit, planToday } from "./trialSlots";
import type { TimeBlock } from "../types";

it("keeps unselected, recurring, split, completed and overnight blocks in place", () => {
  const day = "2026-12-26";
  const base = { startAt: day + "T09:00:00", endAt: day + "T10:00:00",
    status: "planned", taskStatus: "pending" } as TimeBlock;
  const blocks: TimeBlock[] = [
    { ...base, id:"plain" }, { ...base, id:"other" },
    { ...base, id:"repeat", scheduleRuleId:"r" }, { ...base, id:"split", splitGroupId:"s" },
    { ...base, id:"done", status:"completed" },
    { ...base, id:"night", startAt:day+"T21:00:00", endAt:"2026-12-27T01:00:00" },
  ];
  const selected = new Set(blocks.map(b => b.id).filter(id => id !== "other"));
  const rows = planToday(day, 540, blocks, selected);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ block:{ id:"plain" }, fit:{ start:600, end:660 } });
  expect(planToday(day, 1230, blocks, selected)[0].fit).toBeUndefined();
});

it("reserves hidden meetings, merging overlaps and touching fragments", () => {
  const gaps = freeWindows(585, [{start: 640,end: 700},{start:630,end:650},{start:700,end:720}]);
  expect(gaps).toEqual([{start:585,end:630},{start:720,end:1440}]);
  expect(firstFit(gaps,30)).toEqual({start:585,end:615,remaining:15});
  expect(firstFit(gaps,45)?.remaining).toBe(0);
});
it("ignores past intervals and never creates an invalid midnight end", () => {
  expect(firstFit(freeWindows(600,[{start:300,end:400},{start:590,end:660}]),15)?.start).toBe(660);
  expect(firstFit(freeWindows(1425,[]),15)).toBeUndefined();
  expect(firstFit(freeWindows(1424,[]),15)?.end).toBe(1439);
  expect(freeWindows(0,[{start:0,end:1440}])).toEqual([]);
});
