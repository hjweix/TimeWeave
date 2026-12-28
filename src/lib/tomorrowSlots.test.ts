import { describe, expect, it } from "vitest";
import type { TimeBlock } from "../types";
import {
  DAYTIME_RANGE,
  MORNING_RANGE,
  collectTomorrowSources,
  occupiedEntries,
  occupiedOn,
  planTomorrow,
  sameMoves,
  summarizeTomorrow,
  targetDateTime,
} from "./tomorrowSlots";

const TODAY = "2026-08-16";
const TOMORROW = "2026-08-17";

function block(overrides: Partial<TimeBlock> & { id: string; startAt: string; endAt: string }): TimeBlock {
  return {
    instanceId: overrides.instanceId ?? overrides.id,
    fragmentCount: 1,
    taskId: `task-${overrides.id}`,
    taskTitle: overrides.id,
    taskStatus: "pending",
    kind: "focus",
    status: "planned",
    sortOrder: 0,
    createdAt: `${TODAY}T00:00:00`,
    updatedAt: `${TODAY}T00:00:00`,
    scheduleRuleId: null,
    ruleOccurrenceAt: null,
    ruleRevision: null,
    ruleManaged: false,
    splitGroupId: null,
    splitMergeAvailable: false,
    splitMergeReason: null,
    ...overrides,
  };
}

const morning = block({ id: "notes", startAt: `${TODAY}T09:30:00`, endAt: `${TODAY}T10:00:00` });
const proposal = block({ id: "proposal", startAt: `${TODAY}T10:00:00`, endAt: `${TODAY}T11:00:00` });
const video = block({ id: "video", startAt: `${TODAY}T14:00:00`, endAt: `${TODAY}T15:30:00` });

const standup = block({ id: "standup", startAt: `${TOMORROW}T09:00:00`, endAt: `${TOMORROW}T09:30:00` });
const review = block({ id: "review", startAt: `${TOMORROW}T10:00:00`, endAt: `${TOMORROW}T11:00:00` });
const lunch = block({ id: "lunch", startAt: `${TOMORROW}T12:00:00`, endAt: `${TOMORROW}T13:00:00` });
const sync = block({ id: "sync", startAt: `${TOMORROW}T16:00:00`, endAt: `${TOMORROW}T17:00:00` });

describe("collectTomorrowSources", () => {
  it("groups the fragments of one instance and marks plain work movable", () => {
    const sources = collectTomorrowSources([morning, proposal, video], TODAY);
    expect(sources.map((source) => source.instanceId)).toEqual(["notes", "proposal", "video"]);
    expect(sources.every((source) => source.movable)).toBe(true);
  });

  it("keeps split and repeated work visible but out of the movable set", () => {
    const split = block({ id: "split", startAt: `${TODAY}T08:00:00`, endAt: `${TODAY}T08:30:00`, fragmentCount: 2, splitGroupId: "g1" });
    const repeated = block({ id: "repeat", startAt: `${TODAY}T08:00:00`, endAt: `${TODAY}T08:30:00`, ruleManaged: true, scheduleRuleId: "r1" });
    const done = block({ id: "done", startAt: `${TODAY}T08:00:00`, endAt: `${TODAY}T08:30:00`, status: "completed" });
    const sources = collectTomorrowSources([split, repeated, done], TODAY);
    // The order is stable: same start, same end, then the fragment id.
    expect(sources.map((source) => source.instanceId)).toEqual(["repeat", "split"]);
    expect(sources.every((source) => source.movable)).toBe(false);
  });
});

describe("occupiedOn", () => {
  it("counts hidden, done and repeated work but not cancelled work", () => {
    const hidden = block({ id: "hidden", startAt: `${TOMORROW}T08:00:00`, endAt: `${TOMORROW}T08:30:00` });
    const done = block({ id: "done", startAt: `${TOMORROW}T08:30:00`, endAt: `${TOMORROW}T09:00:00`, status: "completed" });
    const cancelled = block({ id: "cancelled", startAt: `${TOMORROW}T09:00:00`, endAt: `${TOMORROW}T09:30:00`, status: "cancelled" });
    const taken = occupiedOn(TOMORROW, [hidden, done, cancelled]);
    expect(taken).toEqual([{ start: 480, end: 510 }, { start: 510, end: 540 }]);
  });

  it("clips a block that reaches into the next morning", () => {
    const crossing = block({ id: "cross", startAt: `${TOMORROW}T23:30:00`, endAt: "2026-08-18T00:30:00" });
    expect(occupiedOn(TOMORROW, [crossing])).toEqual([{ start: 1410, end: 1440 }]);
  });
});

describe("planTomorrow in fit mode", () => {
  const sources = collectTomorrowSources([morning, proposal, video], TODAY);
  const selected = new Set(["notes", "proposal", "video"]);
  const targetBlocks = [standup, review, lunch, sync];

  it("keeps a workable slot, moves the clash and leaves the rest when the range is too small", () => {
    const plans = planTomorrow({
      sources,
      targetDate: TOMORROW,
      targetBlocks,
      selected,
      range: MORNING_RANGE,
      mode: "fit",
    });
    const byId = new Map(plans.map((plan) => [plan.source.instanceId, plan]));
    expect(byId.get("notes")!.reason).toBe("keep");
    expect(byId.get("notes")!.targets).toEqual([{ start: 570, end: 600 }]);
    expect(byId.get("proposal")!.reason).toBe("moved");
    expect(byId.get("proposal")!.targets).toEqual([{ start: 660, end: 720 }]);
    expect(byId.get("video")!.reason).toBe("no-room");
    expect(summarizeTomorrow(plans)).toEqual({ moving: 2, conflicts: 0, staying: 1 });
  });

  it("keeps every slot once the range covers the whole day", () => {
    const plans = planTomorrow({
      sources,
      targetDate: TOMORROW,
      targetBlocks,
      selected,
      range: DAYTIME_RANGE,
      mode: "fit",
    });
    const byId = new Map(plans.map((plan) => [plan.source.instanceId, plan]));
    expect(byId.get("notes")!.reason).toBe("keep");
    expect(byId.get("proposal")!.reason).toBe("moved");
    expect(byId.get("video")!.reason).toBe("keep");
    expect(byId.get("video")!.targets).toEqual([{ start: 840, end: 930 }]);
  });

  it("never places two items on top of each other", () => {
    const first = block({ id: "a", startAt: `${TODAY}T09:00:00`, endAt: `${TODAY}T10:00:00` });
    const second = block({ id: "b", startAt: `${TODAY}T10:00:00`, endAt: `${TODAY}T11:00:00` });
    const plans = planTomorrow({
      sources: collectTomorrowSources([first, second], TODAY),
      targetDate: TOMORROW,
      targetBlocks: [review],
      selected: new Set(["a", "b"]),
      range: DAYTIME_RANGE,
      mode: "fit",
    });
    const slots = plans.flatMap((plan) => plan.targets);
    expect(slots).toHaveLength(2);
    expect(slots[0].start < slots[1].end && slots[1].start < slots[0].end).toBe(false);
  });

  it("leaves repeated and split work where it is", () => {
    const repeated = block({ id: "repeat", startAt: `${TODAY}T09:00:00`, endAt: `${TODAY}T10:00:00`, ruleManaged: true, scheduleRuleId: "r1" });
    const plans = planTomorrow({
      sources: collectTomorrowSources([repeated], TODAY),
      targetDate: TOMORROW,
      targetBlocks: [],
      selected: new Set(["repeat"]),
      range: DAYTIME_RANGE,
      mode: "fit",
    });
    expect(plans[0].reason).toBe("not-eligible");
    expect(plans[0].targets).toEqual([]);
  });

  it("does not plan an item that is not selected", () => {
    const plans = planTomorrow({
      sources,
      targetDate: TOMORROW,
      targetBlocks,
      selected: new Set(["notes"]),
      range: DAYTIME_RANGE,
      mode: "fit",
    });
    expect(plans.find((plan) => plan.source.instanceId === "video")!.reason).toBe("idle");
  });
});

describe("planTomorrow in same mode", () => {
  const sources = collectTomorrowSources([morning, proposal, video], TODAY);
  const selected = new Set(["notes", "proposal", "video"]);

  it("keeps the original clock time and reports the collision", () => {
    const plans = planTomorrow({
      sources,
      targetDate: TOMORROW,
      targetBlocks: [standup, review, lunch, sync],
      selected,
      range: MORNING_RANGE,
      mode: "same",
    });
    const byId = new Map(plans.map((plan) => [plan.source.instanceId, plan]));
    expect(byId.get("notes")!.reason).toBe("keep");
    expect(byId.get("proposal")!.reason).toBe("conflict");
    expect(byId.get("proposal")!.conflict?.taskTitle).toBe("review");
    expect(byId.get("video")!.reason).toBe("keep");
    expect(summarizeTomorrow(plans)).toEqual({ moving: 3, conflicts: 1, staying: 0 });
  });

  it("refuses to plan a fragment that crosses midnight", () => {
    const crossing = block({ id: "cross", startAt: `${TODAY}T23:00:00`, endAt: "2026-08-17T01:00:00" });
    const plans = planTomorrow({
      sources: collectTomorrowSources([crossing], TODAY),
      targetDate: TOMORROW,
      targetBlocks: [],
      selected: new Set(["cross"]),
      range: DAYTIME_RANGE,
      mode: "same",
    });
    expect(plans[0].reason).toBe("not-eligible");
  });
});

describe("targetDateTime", () => {
  it("writes a same-day timestamp and never reaches past the last valid minute", () => {
    expect(targetDateTime(TOMORROW, 660)).toBe("2026-08-17T11:00:00");
    expect(targetDateTime(TOMORROW, 1440)).toBe("2026-08-17T23:55:00");
  });
});

describe("the edges of a free slot", () => {
  const plan = (sources: TimeBlock[], targetBlocks: TimeBlock[], range = DAYTIME_RANGE, mode: "fit" | "same" = "fit") =>
    planTomorrow({
      sources: collectTomorrowSources(sources, TODAY),
      targetDate: TOMORROW,
      targetBlocks,
      selected: new Set(sources.map((source) => source.id)),
      range,
      mode,
    });

  it("uses a slot that ends exactly when the next one starts", () => {
    const busy = block({ id: "busy", startAt: `${TOMORROW}T09:00:00`, endAt: `${TOMORROW}T10:00:00` });
    const work = block({ id: "work", startAt: `${TODAY}T08:00:00`, endAt: `${TODAY}T09:00:00` });
    const plans = plan([work], [busy]);
    expect(plans[0].targets).toEqual([{ start: 600, end: 660 }]);
    expect(plans[0].reason).toBe("moved");
  });

  it("places a slot that fits exactly and refuses one that is a minute short", () => {
    const exact = block({ id: "exact", startAt: `${TODAY}T08:00:00`, endAt: `${TODAY}T10:00:00` });
    const busy = block({ id: "busy", startAt: `${TOMORROW}T11:00:00`, endAt: `${TOMORROW}T13:00:00` });
    expect(plan([exact], [busy], { start: 9 * 60, end: 11 * 60 })[0].targets)
      .toEqual([{ start: 540, end: 660 }]);

    const long = block({ id: "long", startAt: `${TODAY}T08:00:00`, endAt: `${TODAY}T10:01:00` });
    expect(plan([long], [busy], { start: 9 * 60, end: 11 * 60 })[0].reason).toBe("no-room");
  });

  it("leaves everything in place when nothing fits", () => {
    const busy = block({ id: "busy", startAt: `${TOMORROW}T09:00:00`, endAt: `${TOMORROW}T12:00:00` });
    const plans = plan([morning, proposal, video], [busy], { start: 9 * 60, end: 12 * 60 });
    expect(plans.every((item) => item.reason === "no-room")).toBe(true);
    expect(summarizeTomorrow(plans)).toEqual({ moving: 0, conflicts: 0, staying: 3 });
  });

  it("gives the same original slot to one item and moves the other", () => {
    const first = block({ id: "first", startAt: `${TODAY}T09:00:00`, endAt: `${TODAY}T10:00:00` });
    const second = block({ id: "second", startAt: `${TODAY}T09:00:00`, endAt: `${TODAY}T10:00:00` });
    const busy = block({ id: "busy", startAt: `${TOMORROW}T09:00:00`, endAt: `${TOMORROW}T10:00:00` });
    const plans = plan([first, second], [busy]);
    const slots = plans.map((item) => item.targets[0]?.start ?? null);
    expect(slots).toContain(600);
    expect(slots).toContain(660);
    expect(new Set(slots).size).toBe(2);
  });

  it("does not depend on the order of the blocks", () => {
    const ordered = plan([morning, proposal], [standup, review]);
    const shuffled = plan([proposal, morning], [review, standup]);
    expect(shuffled.map((item) => [item.source.instanceId, item.targets[0]]))
      .toEqual(ordered.map((item) => [item.source.instanceId, item.targets[0]]));
  });

  it("keeps the work inside the range even when the day is nearly full", () => {
    const busy = block({ id: "busy", startAt: `${TOMORROW}T09:00:00`, endAt: `${TOMORROW}T23:00:00` });
    const work = block({ id: "work", startAt: `${TODAY}T07:00:00`, endAt: `${TODAY}T08:00:00` });
    expect(plan([work], [busy])[0].reason).toBe("no-room");
  });
});

describe("the edges of a day", () => {
  it("moves work across a month boundary", () => {
    const lastDay = "2026-08-31";
    const nextDay = "2026-09-01";
    const work = block({ id: "work", startAt: `${lastDay}T09:00:00`, endAt: `${lastDay}T10:00:00` });
    const plans = planTomorrow({
      sources: collectTomorrowSources([work], lastDay),
      targetDate: nextDay,
      targetBlocks: [],
      selected: new Set(["work"]),
      range: MORNING_RANGE,
      mode: "fit",
    });
    expect(plans[0].targets).toEqual([{ start: 540, end: 600 }]);
    expect(targetDateTime(nextDay, 540)).toBe("2026-09-01T09:00:00");
  });

  it("moves work across a year boundary", () => {
    const lastDay = "2026-12-31";
    const nextDay = "2027-01-01";
    const work = block({ id: "work", startAt: `${lastDay}T09:00:00`, endAt: `${lastDay}T10:00:00` });
    const plans = planTomorrow({
      sources: collectTomorrowSources([work], lastDay),
      targetDate: nextDay,
      targetBlocks: [],
      selected: new Set(["work"]),
      range: MORNING_RANGE,
      mode: "fit",
    });
    expect(plans[0].targets).toEqual([{ start: 540, end: 600 }]);
  });

  it("reads the occupancy of the target day in order", () => {
    const entries = occupiedEntries(TOMORROW, [sync, standup, review]);
    expect(entries.map((entry) => entry.title)).toEqual(["standup", "review", "sync"]);
    expect(entries[0]).toMatchObject({ start: 540, end: 570, kind: "focus" });
  });
});

describe("the batch limit", () => {
  it("plans forty items and refuses the forty first", () => {
    const many = Array.from({ length: 41 }, (_, index) => block({
      id: `item-${index}`,
      startAt: `${TODAY}T${String(6 + Math.floor(index / 4)).padStart(2, "0")}:${String((index % 4) * 15).padStart(2, "0")}:00`,
      endAt: `${TODAY}T${String(6 + Math.floor(index / 4)).padStart(2, "0")}:${String((index % 4) * 15 + 15).padStart(2, "0")}:00`,
    }));
    const sources = collectTomorrowSources(many, TODAY);
    expect(sources).toHaveLength(41);
    const plans = planTomorrow({
      sources,
      targetDate: TOMORROW,
      targetBlocks: [],
      selected: new Set(sources.slice(0, 40).map((source) => source.instanceId)),
      range: DAYTIME_RANGE,
      mode: "fit",
    });
    expect(plans.filter((item) => item.reason !== "idle")).toHaveLength(40);
  });
});

describe("sameMoves", () => {
  it("sees the same batch as unchanged and a different one as changed", () => {
    const first = [{ type: "move", blockId: "a", newStart: "2026-08-17T09:00:00", newEnd: "2026-08-17T10:00:00" }];
    const same = [{ type: "move", blockId: "a", newStart: "2026-08-17T09:00:00", newEnd: "2026-08-17T10:00:00" }];
    const other = [{ type: "move", blockId: "a", newStart: "2026-08-17T11:00:00", newEnd: "2026-08-17T12:00:00" }];
    expect(sameMoves(first, same)).toBe(true);
    expect(sameMoves(first, other)).toBe(false);
    expect(sameMoves(first, [...first, ...other])).toBe(false);
  });
});
