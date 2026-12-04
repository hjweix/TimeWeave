import { describe, it, expect } from "vitest";
import { TaskDomain } from "./taskDomain";
import cases from "./contractCases.json";
function scenario(kind: string) {
    const d = new TaskDomain();
    d.today = () => cases.day;
    d.now = () => cases.day + "T09:00:00";
    const call = (name: string, args: any = {}) => d.invoke(name, args);
    const make = (title = "方案") => call("create_task", { input: { title, priority: 2 } });
    const time = (task: string, start = "09:00", end = "12:00") => call("create_time_block", { input: { taskId: task, startAt: `${cases.day}T${start}:00`, endAt: `${cases.day}T${end}:00`, kind: "focus" } });
    const status = (task: string) => call("get_task", { id: task }).status;
    const complete = (id: string) => call("update_time_block", { id, input: { status: "completed" } });
    const rejected = (fn: () => unknown) => { try {
        fn();
        return false;
    }
    catch {
        return true;
    } };
    if (kind === "ordinary") {
        const task = make(), initial = status(task.id), block = time(task.id), scheduled = status(task.id);
        complete(block.id);
        const completed = status(task.id);
        call("set_task_completed", { id: task.id, completed: false });
        const restored = status(task.id);
        call("delete_time_block", { id: block.id });
        return { initial, scheduled, completed, restored, removed: status(task.id), taskCount: call("list_tasks").length };
    }
    if (kind === "split") {
        const t = make(), source = time(t.id), m = make("会议"), inserted = time(m.id, "10:00", "11:00");
        call("insert_time_block", { targetBlockId: source.id, insertedBlockId: inserted.id, insertedStartAt: inserted.startAt, insertedEndAt: inserted.endAt });
        const blocks = call("list_time_blocks");
        complete(source.id);
        const afterFirst = status(t.id);
        complete(blocks.find((b: any) => b.taskId === t.id && b.id !== source.id).id);
        return { fragments: blocks.length, tasks: call("get_daily_summary", { date: cases.day }).scheduledItemCount, afterFirst, afterAll: status(t.id), completedInstances: call("list_completed_tasks").length };
    }
    if (kind === "repeat") {
        const t = make();
        call("create_schedule_rule", { input: { taskId: t.id, enabled: true, cadence: "daily", interval: 1, weekdays: 127, startDate: cases.day, endDate: null, startTime: "09:00", endTime: "10:00", maxOccurrences: 3 } });
        const blocks = call("list_time_blocks"), generated = blocks.length;
        complete(blocks[0].id);
        call("apply_user_schedule_action", { input: { type: "delete_occurrence", instanceId: blocks[1].instanceId, scope: "this" } });
        call("refresh_schedule_rules");
        return { generated, afterRefresh: d.data.instances.length, history: call("list_completed_tasks").length, remaining: call("list_time_blocks").filter((b: any) => b.status === "planned").length, firstCompleted: call("list_time_blocks").find((b: any) => b.id === blocks[0].id).status === "completed" };
    }
    if (kind === "undo") {
        const t = make(), b = time(t.id);
        const op = call("apply_user_schedule_action", { input: { type: "delete", blockId: b.id } });
        const afterDelete = call("list_time_blocks").length;
        call("undo_user_schedule_action", { operationId: op.id });
        const afterUndo = call("list_time_blocks").length, twiceRejected = rejected(() => call("undo_user_schedule_action", { operationId: op.id }));
        const p = call("prepare_agent_schedule", { input: { changes: [{ type: "move", blockId: b.id, newStart: `${cases.day}T13:00:00`, newEnd: `${cases.day}T14:00:00` }] } });
        call("update_task", { id: t.id, input: { title: "Changed" } });
        return { afterDelete, afterUndo, twiceRejected, conflictRejected: rejected(() => call("apply_agent_schedule", { proposalId: p.id })) };
    }
    const emptyRejected = rejected(() => call("create_task", { input: { title: " " } })), priorityRejected = rejected(() => call("create_task", { input: { title: "Bad", priority: 4 } })), t = make(), rangeRejected = rejected(() => time(t.id, "12:00", "09:00"));
    return { emptyRejected, priorityRejected, rangeRejected, tasks: call("list_tasks").length, fragments: call("list_time_blocks").length };
}
describe("unified Rust/browser shared contract", () => { for (const test of cases.cases)
    it(test.kind, () => expect(scenario(test.kind)).toEqual(test.expected)); });
