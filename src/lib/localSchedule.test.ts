import { describe, expect, it } from "vitest";
import { parseLocalSchedule, matchingTasks } from "./localSchedule";

describe("offline schedule draft", () => {
  const parse = (text: string) => parseLocalSchedule(text, "2026-12-31");
  it("preserves 安排 inside an existing task title", () => {
    expect(parse("今天下午四点安排待安排，半小时")).toEqual({
      date: "2026-12-31", time: "16:00", title: "待安排", duration: 30,
    });
  });
  it("resolves the local year boundary and Chinese clock", () => {
    expect(parse("明天下午三点安排产品评审，半小时")).toEqual({
      date: "2027-01-01", time: "15:00", title: "产品评审", duration: 30,
    });
    expect(parse("后天上午十点半安排设计，四十五分钟")).toMatchObject({ time:"10:30", duration:45 });
    expect(parse("今天 14:05 安排 读书 1小时")).toMatchObject({ time:"14:05", duration:60, title:"读书" });
  });
  it("does not guess ambiguous or incomplete times", () => {
    expect(parse("明天三点安排评审")).toMatchObject({time:"", duration:null, title:"评审"});
    expect(parse("安排写作，30分钟")).toMatchObject({date:"", time:"", title:"写作"});
    for(const text of ["明天上午或下午三点安排写作","明天25:10安排写作","今天下午三点或四点安排写作","不要安排写作"]) {
      expect(parse(text).time).toBe("");
    }
  });
  it("requires a choice for duplicate or partial names and skips closed tasks", () => {
    const tasks = ["评审","评审","周评审","评审"].map((title,i) => ({id:String(i), title,
      status:i===3 ? "completed" as const : "pending" as const}));
    expect(matchingTasks(tasks,"评审").map(t=>t.id)).toEqual(["0","1"]);
    expect(matchingTasks(tasks,"评").length).toBe(3);
    expect(matchingTasks(tasks,"不存在")).toEqual([]);
    expect(matchingTasks([{...tasks[0], unscheduled:false}],"评审")).toEqual([]);
  });
});
