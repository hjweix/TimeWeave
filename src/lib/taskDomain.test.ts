import { describe, it, expect } from "vitest";
import { TaskDomain } from "./taskDomain";

describe("unified task lifecycle edges", () => {
  function setup() {
    const domain = new TaskDomain();
    domain.today = () => "2026-11-19";
    const call = (command: string, args: any = {}) => domain.invoke(command, args);
    return { domain, call };
  }
  it("preserves meeting type, finishes a bounded series and restores only one occurrence", () => {
    const { call } = setup();
    const created = call("create_scheduled_task", { input: { title: "例会", kind: "meeting", startAt: "2026-11-19T09:00:00", endAt: "2026-11-19T10:00:00", recurrence: { enabled: true, cadence: "daily", interval: 1, weekdays: 127, startDate: "2026-11-19", startTime: "09:00", endTime: "10:00", maxOccurrences: 3 } } });
    const blocks = call("list_time_blocks");
    expect(blocks).toHaveLength(3);
    expect(blocks.every((b: any) => b.kind === "meeting")).toBe(true);
    for (const block of blocks) call("update_time_block", { id: block.id, input: { status: "completed" } });
    expect(call("get_task", { id: created.task.id }).status).toBe("completed");
    const history = call("list_completed_tasks");
    expect(history).toHaveLength(3);
    call("restore_task_instance", { instanceId: history[1].instanceId });
    expect(call("list_completed_tasks")).toHaveLength(2);
    expect(call("get_task", { id: created.task.id }).status).toBe("pending");
  });
  it("future rule edits retain completed history and cancellation exceptions", () => {
    const { call } = setup();
    const task = call("create_task", { input: { title: "重复" } });
    const input = { taskId: task.id, enabled: true, cadence: "daily", interval: 1, weekdays: 127, startDate: "2026-11-19", startTime: "09:00", endTime: "10:00", maxOccurrences: 3 };
    const rule = call("create_schedule_rule", { input });
    const blocks = call("list_time_blocks");
    call("update_time_block", { id: blocks[0].id, input: { status: "completed" } });
    call("apply_user_schedule_action", { input: { type: "delete_occurrence", instanceId: blocks[1].instanceId, scope: "this" } });
    call("update_schedule_rule", { id: rule.id, input: { ...input, fromDate: "2026-11-20", startTime: "11:00", endTime: "12:00" } });
    call("refresh_schedule_rules");
    const result = call("list_time_blocks");
    expect(result).toHaveLength(2);
    expect(result.find((b: any) => b.id === blocks[0].id)).toMatchObject({ status: "completed", startAt: blocks[0].startAt });
    expect(result.find((b: any) => b.startAt.startsWith("2026-11-21"))?.startAt).toBe("2026-11-21T11:00:00");
  });
  it("ending an untouched series removes it from unfinished task views", () => {
    const { call } = setup();
    const task = call("create_task", { input: { title: "已结束系列" } });
    const rule = call("create_schedule_rule", { input: { taskId: task.id, enabled: true, cadence: "daily", interval: 1, weekdays: 127, startDate: "2026-11-19", startTime: "09:00", endTime: "10:00", maxOccurrences: 3 } });
    call("delete_schedule_rule", { id: rule.id });
    expect(call("get_task", { id: task.id }).status).toBe("cancelled");
    expect(call("list_time_blocks")).toHaveLength(0);
  });

});
