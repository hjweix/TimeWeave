/** Browser development implementation of the unified task/instance/fragment contract. */
import type { Task, TimeBlock, TimeBlockKind, ScheduleRule, AppPreferences, CompletedTask, Project, ProjectRef } from "../types";
import { toDateStr, dateTimeFromMinutes } from "./time";
type Definition = Omit<Task, "unscheduled" | "status" | "completedAt" | "recurring" | "todayInstanceId" | "todayState" | "todayFragmentCount" | "project"> & { projectId: string | null };
type ProjectRecord = Project;
type Instance = {
    id: string;
    taskId: string;
    ruleId: string | null;
    date: string | null;
    plannedDay: string | null;
    state: "pending" | "completed" | "cancelled";
    completedAt: string | null;
};
type Fragment = {
    id: string;
    instanceId: string;
    startAt: string;
    endAt: string;
    kind: TimeBlockKind;
    completedAt: string | null;
};
type Rule = {
    kind: TimeBlockKind;
} & Pick<ScheduleRule, "id" | "taskId" | "enabled" | "cadence" | "interval" | "weekdays" | "startDate" | "endDate" | "startTime" | "endTime" | "maxOccurrences">;
type Domain = {
    projects: ProjectRecord[];
    tasks: Definition[];
    instances: Instance[];
    fragments: Fragment[];
    rules: Rule[];
    splits: Array<{
        id: string;
        instanceId: string;
        original: Fragment[];
        expected: Fragment[];
        insertionId: string;
    }>;
};
type Operation = {
    id: string;
    source: "agent" | "user_action";
    before: Domain;
    after: Domain;
    changes: any[];
    at: string;
    undone: boolean;
};
const clone = <T>(value: T): T => structuredClone(value);
const json = (value: unknown) => JSON.stringify(value);
const fail = (message: string): never => { throw new Error(message); };
function validateDate(value: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || toDateStr(new Date(value + "T12:00:00")) !== value)
    fail("日期无效。"); }
function timestamp(value: string) { if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value) || !Number.isFinite(new Date(value).getTime()))
    fail("日期时间无效。"); validateDate(value.slice(0, 10)); if (Number(value.slice(11, 13)) > 23 || Number(value.slice(14, 16)) > 59)
    fail("时间无效。"); return value.slice(0, 16) + ":00"; }
function range(start: string, end: string) { const s = timestamp(start), e = timestamp(end); if (e <= s)
    fail("结束时间必须晚于开始时间。"); return [s, e]; }
function validKind(kind: string) { if (!["focus", "meeting", "interruption", "break", "routine"].includes(kind))
    fail("未知任务类型。"); return kind as TimeBlockKind; }
function plusDays(day: string, count: number) { const date = new Date(day + "T12:00:00"); date.setDate(date.getDate() + count); return toDateStr(date); }
const defaults: AppPreferences = { defaultDurationMinutes: 60, defaultTimeBlockKind: "focus", agentLlmProvider: "ollama", agentLlmEnabled: true, agentLlmBaseUrl: "http://localhost:11434/v1", agentLlmApiKeyConfigured: null, agentLlmModel: "qwen3.5:0.8b" };
export class TaskDomain {
    data: Domain = { projects: [], tasks: [], instances: [], fragments: [], rules: [], splits: [] };
    preferences: AppPreferences = clone(defaults);
    operations: Operation[] = [];
    proposals: Array<{
        id: string;
        changes: any[];
        before: Domain;
        at: string;
        status: string;
    }> = [];
    sessions: any[] = [];
    messages: any[] = [];
    grants: Record<string, string[]> = {};
    dockHidden = false;
    sync = { enabled: false, available: true, reason: null as string | null, remoteDir: "/mock/iCloud Drive/TimeWeave/tasks-v1", state: "idle", lastSyncedAt: null as string | null, lastImportedAt: null as string | null, lastError: null as string | null };
    backups: Record<string, {
        format: string;
        data: Domain;
        preferences: AppPreferences;
    }> = {};
    now = () => new Date().toISOString().slice(0, 19);
    today = () => toDateStr(new Date());
    private id(): string { return crypto.randomUUID(); }
    definition(id: string) { return this.data.tasks.find(t => t.id === id) ?? fail("找不到任务。"); }
    project(id: string) { return this.data.projects.find(p => p.id === id) ?? fail("找不到项目。"); }
    private projectRef(id: string | null | undefined): ProjectRef | null { const p = id ? this.data.projects.find(p => p.id === id) : null; return p ? { id: p.id, name: p.name } : null; }
    private resolveProject(input: any): string | null {
        if (input.projectId) return this.project(String(input.projectId)).id;
        const raw = String(input.projectName ?? "").trim();
        if (!raw) return null;
        const name = raw.split(/\s+/).join(" ");
        if ([...name].length > 40) fail("项目名称不能超过 40 个字符。");
        const key = name.toLocaleLowerCase();
        const existing = this.data.projects.find(p => p.name.toLocaleLowerCase() === key);
        if (existing) return existing.id;
        const at = this.now(), project = { id: this.id(), name, createdAt: at, updatedAt: at };
        this.data.projects.push(project);
        return project.id;
    }
    instance(id: string) { return this.data.instances.find(i => i.id === id) ?? fail("找不到执行实例。"); }
    fragment(id: string) { return this.data.fragments.find(f => f.id === id) ?? fail("找不到时间片段。"); }
    parts(id: string) { return this.data.fragments.filter(f => f.instanceId === id).sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id)); }
    current(task: string, day = this.today()) { return this.data.instances.find(i => i.taskId === task && (i.ruleId === null || i.date === day)); }
    task(id: string): Task {
        const t = this.definition(id), instances = this.data.instances.filter(i => i.taskId === id);
        const current = this.current(id);
        const recurring = this.data.rules.some(r => r.taskId === id);
        const pending = instances.some(i => i.state === "pending");
        const enabled = this.data.rules.some(r => r.taskId === id && r.enabled && (!r.endDate || r.endDate >= this.today()) && (!r.maxOccurrences || instances.filter(i => i.ruleId === r.id).length < r.maxOccurrences));
        const unscheduled = instances.some(i => i.state === "pending" && this.parts(i.id).length === 0);
        return { ...clone(t), status: !pending && !enabled && instances.some(i => i.state === "completed") ? "completed" : !pending && !enabled ? "cancelled" : "pending", unscheduled, completedAt: instances.map(i => i.completedAt).filter((v): v is string => !!v).sort().slice(-1)[0] ?? null, recurring, todayInstanceId: current?.id ?? null, todayState: current?.state ?? null, todayFragmentCount: current ? this.parts(current.id).length : 0, project: this.projectRef(t.projectId) };
    }
    block(id: string): TimeBlock {
        const f = this.fragment(id), i = this.instance(f.instanceId), t = this.definition(i.taskId);
        const split = this.data.splits.slice().reverse().find(s => s.instanceId === i.id && s.expected.some(f => f.id === id));
        const unchanged = split && json(this.parts(i.id)) === json(split.expected);
        const insertionExists = split && this.data.fragments.some(f => f.id === split.insertionId);
        return { instanceId: i.id, fragmentCount: this.parts(i.id).length, id: f.id, taskId: i.taskId, taskTitle: t.title, taskStatus: i.state === "completed" ? "completed" : "pending", kind: f.kind, startAt: f.startAt, endAt: f.endAt, status: f.completedAt ? "completed" : "planned", sortOrder: 0, createdAt: t.createdAt, updatedAt: t.updatedAt, scheduleRuleId: i.ruleId, ruleOccurrenceAt: i.date, ruleRevision: null, ruleManaged: !!i.ruleId, splitGroupId: split?.id ?? null, splitMergeAvailable: !!split && !!unchanged && !insertionExists, splitMergeReason: split ? insertionExists ? "仍有插入任务" : !unchanged ? "原片段已修改或执行" : null : null, project: this.projectRef(t.projectId) };
    }
    blocks() { return this.data.fragments.filter(f => this.instance(f.instanceId).state !== "cancelled").map(f => this.block(f.id)).sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id)); }
    create(input: any): Task {
        if (!String(input.title ?? "").trim())
            fail("任务名称不能为空。");
        const priority = input.priority ?? 0;
        if (!Number.isInteger(priority) || priority < 0 || priority > 3)
            fail("优先级必须在 0 到 3 之间。");
        const visibility = input.visibility ?? "private";
        if (!["private", "shareable"].includes(visibility))
            fail("隐私设置无效。");
        const projectId = this.resolveProject(input);
        const id = this.id(), instance = this.id(), at = this.now();
        this.data.tasks.push({ id, title: input.title.trim(), markdownContent: input.markdownContent ?? "", priority, visibility, projectId, createdAt: at, updatedAt: at, inboxSortOrder: this.data.tasks.length, tags: [...new Set<string>((input.tags ?? []).map((t: string) => t.trim()).filter(Boolean))].sort() });
        this.data.instances.push({ id: instance, taskId: id, ruleId: null, date: null, plannedDay: null, state: input.status === "completed" ? "completed" : "pending", completedAt: input.status === "completed" ? at : null });
        return this.task(id);
    }
    schedule(task: string, start: string, end: string, kind: string, id = this.id()) {
        const [s, e] = range(start, end);
        const i = this.current(task, s.slice(0, 10)) ?? fail("所选日期没有未完成任务。");
        if (i.state !== "pending")
            fail("请先恢复此任务。");
        if (this.parts(i.id).length)
            fail("已有具体时间，请改期。");
        if (this.data.fragments.some(f => f.id === id))
            fail("时间片段已存在。");
        this.data.fragments.push({ id, instanceId: i.id, startAt: s, endAt: e, kind: validKind(kind), completedAt: null });
        i.plannedDay = null;
        return this.block(id);
    }
    private recompute(id: string) { const i = this.instance(id), parts = this.parts(id); if (i.state === "cancelled")
        return; i.state = parts.length && parts.every(f => f.completedAt) ? "completed" : "pending"; i.completedAt = i.state === "completed" ? this.now() : null; }
    completeFragment(id: string, completed: boolean) { const f = this.fragment(id); if (this.instance(f.instanceId).state === "cancelled")
        fail("此实例已取消。"); f.completedAt = completed ? this.now() : null; this.recompute(f.instanceId); return this.block(id); }
    completeInstance(id: string, completed: boolean) { const i = this.instance(id); if (i.state === "cancelled")
        fail("此实例已取消。"); if (completed && this.parts(id).length > 1)
        fail("任务已切分，请逐段完成。"); for (const f of this.parts(id))
        f.completedAt = completed ? this.now() : null; i.state = completed ? "completed" : "pending"; i.completedAt = completed ? this.now() : null; if (completed)
        i.plannedDay = null; }
    removeFragment(id: string) { const f = this.fragment(id); this.data.fragments = this.data.fragments.filter(p => p.id !== id); this.recompute(f.instanceId); }
    move(id: string, start: string, end: string) { const [s, e] = range(start, end), f = this.fragment(id); if (this.instance(f.instanceId).state !== "pending")
        fail("请先恢复已完成任务。"); f.startAt = s; f.endAt = e; return this.block(id); }
    split(target: string, insertion: string) { const source = this.fragment(target), insert = this.fragment(insertion); if (source.instanceId === insert.instanceId || source.completedAt || insert.completedAt)
        fail("不能切分同一实例或已完成片段。"); if (new Date(insert.startAt).getTime() - new Date(source.startAt).getTime() < 300000 || new Date(source.endAt).getTime() - new Date(insert.endAt).getTime() < 300000)
        fail("两侧至少保留 5 分钟。"); const original = clone(this.parts(source.instanceId)); const last = { ...clone(source), id: this.id(), startAt: insert.endAt }; source.endAt = insert.startAt; this.data.fragments.push(last); const id = this.id(); this.data.splits.push({ id, instanceId: source.instanceId, original, expected: clone(this.parts(source.instanceId)), insertionId: insertion }); return this.block(insertion); }
    merge(id: string) { const s = this.data.splits.find(s => s.id === id) ?? fail("找不到切分记录。"); if (this.data.fragments.some(f => f.id === s.insertionId))
        fail("请先移除插入任务。"); if (json(this.parts(s.instanceId)) !== json(s.expected))
        fail("原片段已修改或执行，无法合并。"); this.data.fragments = this.data.fragments.filter(f => f.instanceId !== s.instanceId).concat(clone(s.original)); return this.block(s.original[0].id); }
    ruleView(rule: Rule): ScheduleRule { return { ...clone(rule), mode: "fixed_slot", windowStart: null, windowEnd: null, durationMinutes: null, revision: 1, generatedUntil: null, createdAt: "", updatedAt: "" }; }
    private occurs(rule: Rule, day: string) { if (day < rule.startDate || (rule.endDate && day > rule.endDate))
        return false; const a = new Date(rule.startDate + "T12:00:00"), d = new Date(day + "T12:00:00"), days = Math.round((d.getTime() - a.getTime()) / 86400000); return rule.cadence === "daily" ? days % rule.interval === 0 : rule.cadence === "weekly" ? Math.floor(days / 7) % rule.interval === 0 && !!(rule.weekdays & (1 << ((d.getDay() + 6) % 7))) : rule.cadence === "monthly" ? d.getDate() === a.getDate() && ((d.getFullYear() - a.getFullYear()) * 12 + d.getMonth() - a.getMonth()) % rule.interval === 0 : d.getDate() === a.getDate() && d.getMonth() === a.getMonth() && (d.getFullYear() - a.getFullYear()) % rule.interval === 0; }
    generate(rule: Rule, from = rule.startDate) {
        if (!rule.enabled)
            return;
        const through = plusDays(this.today(), 90);
        let ordinal = 0, steps = 0;
        for (let day = rule.startDate; day <= through; day = plusDays(day, 1)) {
            if (++steps > 36600)
                fail("重复生成范围超过 100 年。");
            if (!this.occurs(rule, day))
                continue;
            ordinal++;
            if (rule.maxOccurrences && ordinal > rule.maxOccurrences)
                break;
            if (day < from || this.data.instances.some(i => i.ruleId === rule.id && i.date === day))
                continue;
            const i: Instance = { id: this.id(), taskId: rule.taskId, ruleId: rule.id, date: day, plannedDay: null, state: "pending", completedAt: null };
            this.data.instances.push(i);
            this.data.fragments.push({ id: this.id(), instanceId: i.id, startAt: day + "T" + rule.startTime + ":00", endAt: day + "T" + rule.endTime + ":00", kind: rule.kind, completedAt: null });
        }
    }
    setRule(input: any, id?: string) {
        if (input.mode && input.mode !== "fixed_slot")
            fail("时间窗口候选已移除。");
        validateDate(input.startDate);
        if (input.endDate) {
            validateDate(input.endDate);
            if (input.endDate < input.startDate)
                fail("重复结束日期无效。");
        }
        range(input.startDate + "T" + input.startTime, input.startDate + "T" + input.endTime);
        if (!["daily", "weekly", "monthly", "yearly"].includes(input.cadence ?? "weekly") || !Number.isInteger(input.interval ?? 1) || input.interval < 1 || (input.cadence === "weekly" && !input.weekdays) || input.maxOccurrences !== null && input.maxOccurrences !== undefined && (!Number.isInteger(input.maxOccurrences) || input.maxOccurrences < 1))
            fail("重复规则参数无效。");
        const rule: Rule = { kind: this.data.rules.find(r => r.id === id)?.kind ?? this.data.fragments.find(f => this.instance(f.instanceId).taskId === input.taskId)?.kind ?? "focus", id: id ?? this.id(), taskId: input.taskId, enabled: input.enabled ?? true, cadence: input.cadence ?? "weekly", interval: input.interval ?? 1, weekdays: input.weekdays, startDate: input.startDate, endDate: input.endDate ?? null, startTime: input.startTime, endTime: input.endTime, maxOccurrences: input.maxOccurrences ?? null };
        this.definition(input.taskId);
        if (id) {
            const existing = this.data.rules.find(r => r.id === id) ?? fail("找不到重复规则。");
            if (existing.taskId !== input.taskId)
                fail("不能更换重复任务。");
            const from = input.fromDate ?? this.today();
            const deleted = new Set(this.data.instances.filter(i => i.ruleId === id && i.date! >= from && i.state === "pending").map(i => i.id));
            this.data.instances = this.data.instances.filter(i => !deleted.has(i.id));
            this.data.fragments = this.data.fragments.filter(f => !deleted.has(f.instanceId));
            this.data.splits = this.data.splits.filter(s => !deleted.has(s.instanceId));
            Object.assign(existing, rule);
            this.generate(existing, from);
            return this.ruleView(existing);
        }
        const ordinary = this.data.instances.find(i => i.taskId === input.taskId && i.ruleId === null);
        if (ordinary && ordinary.state !== "pending")
            fail("任务已有执行记录。");
        this.data.rules.push(rule);
        if (ordinary && this.parts(ordinary.id).length) {
            const date = this.parts(ordinary.id)[0].startAt.slice(0, 10);
            if (!this.occurs(rule, date))
                fail("首个时间不符合重复规则。");
            ordinary.ruleId = rule.id;
            ordinary.date = date;
            ordinary.plannedDay = null;
        }
        else if (ordinary)
            this.data.instances = this.data.instances.filter(i => i.id !== ordinary.id);
        this.generate(rule);
        return this.ruleView(rule);
    }
    endSeries(id: string, from = this.today()) { const r = this.data.rules.find(r => r.id === id) ?? fail("找不到重复规则。"); r.enabled = false; r.endDate = plusDays(from, -1); for (const i of this.data.instances.filter(i => i.ruleId === id && i.date! >= from && i.state === "pending")) {
        i.state = "cancelled";
        i.plannedDay = null;
        this.data.fragments = this.data.fragments.filter(f => f.instanceId !== i.id);
    } }
    summary(day: string) { validateDate(day); const blocks = this.blocks().filter(b => b.startAt < plusDays(day, 1) + "T00:00:00" && b.endAt > day + "T00:00:00"); const instances = new Set(blocks.map(b => this.fragment(b.id).instanceId)), completed = [...instances].filter(id => this.instance(id).state === "completed").length; const minutes = (b: TimeBlock) => Math.max(0, (Math.min(new Date(b.endAt).getTime(), new Date(plusDays(day, 1) + "T00:00:00").getTime()) - Math.max(new Date(b.startAt).getTime(), new Date(day + "T00:00:00").getTime())) / 60000); return { date: day, scheduledItemCount: instances.size, completedItemCount: completed, completionRate: instances.size ? completed / instances.size * 100 : 0, scheduledDurationMinutes: blocks.reduce((sum, b) => sum + minutes(b), 0), plannedFocusMinutes: blocks.filter(b => b.kind === "focus").reduce((sum, b) => sum + minutes(b), 0), plannedInterruptionMinutes: blocks.filter(b => b.kind === "interruption").reduce((sum, b) => sum + minutes(b), 0), longestPlannedFocusMinutes: Math.max(0, ...blocks.filter(b => b.kind === "focus").map(minutes)), timeline: blocks.map(b => ({ ...b, instanceStatus:b.taskStatus, visibility: this.definition(b.taskId).visibility })), insight: `${day === this.today() ? "今天" : `${day} `}安排 ${instances.size} 项任务，完成 ${completed} 项。` }; }
    private action(input: any) { switch (input.type) {
        case "delete_occurrence": {
            const i = this.instance(input.instanceId);
            if (!i.ruleId)
                fail("此任务不是重复任务。");
            if (input.scope === "future")
                return this.endSeries(i.ruleId!, i.date!);
            if (input.scope !== "this")
                fail("删除范围无效。");
            i.state = "cancelled";
            i.completedAt = null;
            i.plannedDay = null;
            this.data.fragments = this.data.fragments.filter(f => f.instanceId !== i.id);
            return;
        }
        case "create":
        case "create_planned":
            if (input.requireFree)
                this.ensureFree(input.startAt, input.endAt);
            return this.schedule(input.taskId, input.startAt, input.endAt, input.kind);
        case "move": return this.move(input.blockId, input.newStart, input.newEnd);
        case "resize": return this.move(input.blockId, this.fragment(input.blockId).startAt, input.newEnd);
        case "insert":
            this.move(input.insertedBlockId, input.insertedStartAt, input.insertedEndAt);
            return this.split(input.targetBlockId, input.insertedBlockId);
        case "complete": return this.completeFragment(input.blockId, input.status === "completed");
        case "delete": return this.removeFragment(input.blockId);
        case "delete_task": {
            const ids = new Set(this.data.instances.filter(i => i.taskId === input.taskId).map(i => i.id));
            this.data.tasks = this.data.tasks.filter(t => t.id !== input.taskId);
            this.data.instances = this.data.instances.filter(i => !ids.has(i.id));
            this.data.fragments = this.data.fragments.filter(f => !ids.has(f.instanceId));
            this.data.rules = this.data.rules.filter(r => r.taskId !== input.taskId);
            this.data.splits = this.data.splits.filter(s => !ids.has(s.instanceId));
            return;
        }
        default: fail("不支持此任务操作。");
    } }
    private ensureFree(start: string, end: string) { const [s, e] = range(start, end); if (this.blocks().some(b => b.startAt < e && b.endAt > s))
        fail("该时间已有任务。"); }
    private change(input: any) { if (input.type === "create") {
        this.ensureFree(input.startAt, input.endAt);
        let task = input.taskId;
        if (!this.data.tasks.some(t => t.id === task)) {
            if (!input.taskTitle)
                fail("找不到任务。");
            task = this.create({ title: input.taskTitle }).id;
        }
        return this.schedule(task, input.startAt, input.endAt, input.kind, input.blockId);
    } return this.action(input); }
    private record(source: Operation["source"], before: Domain, changes: any[], id = this.id()) { this.operations.push({ id, source, before, after: clone(this.data), changes, at: this.now(), undone: false }); return { id, status: "applied", changedCount: changes.length }; }
    private completed(): CompletedTask[] { return this.data.instances.filter(i => i.state === "completed").sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)).map(i => ({ instanceId: i.id, task: { ...this.task(i.taskId), status: "completed", completedAt: i.completedAt }, date: i.date, completedAt: i.completedAt!, fragmentId: this.parts(i.id)[0]?.id ?? null })); }
    invoke(command: string, args: any = {}) { const before = clone(this.data); try {
        return clone(this.dispatch(command, args));
    }
    catch (error) {
        this.data = before;
        throw error;
    } }
    private dispatch(command: string, a: any): any {
        const input = a.input ?? {};
        switch (command) {
            case "list_tasks": return this.data.tasks.map(t => this.task(t.id)).filter(t => !a.status || t.status === a.status);
            case "get_task": return this.data.tasks.some(t => t.id === a.id) ? this.task(a.id) : null;
            case "create_task": return this.create(input);
            case "update_task": {
                const t = this.definition(a.id);
                if (input.title !== undefined && !input.title.trim())
                    fail("任务名称不能为空。");
                if (input.priority !== undefined && (!Number.isInteger(input.priority) || input.priority < 0 || input.priority > 3))
                    fail("优先级无效。");
                for (const key of ["title", "markdownContent", "priority", "visibility"] as const)
                    if (input[key] !== undefined)
                        (t as any)[key] = input[key];
                t.updatedAt = this.now();
                if (input.status === "completed")
                    this.completeInstance(this.current(t.id)?.id ?? fail("今天没有执行实例。"), true);
                return this.task(t.id);
            }
            case "delete_task": {
                this.definition(a.id);
                const ids = new Set(this.data.instances.filter(i => i.taskId === a.id).map(i => i.id));
                this.data.tasks = this.data.tasks.filter(t => t.id !== a.id);
                this.data.instances = this.data.instances.filter(i => !ids.has(i.id));
                this.data.fragments = this.data.fragments.filter(f => !ids.has(f.instanceId));
                this.data.rules = this.data.rules.filter(r => r.taskId !== a.id);
                this.data.splits = this.data.splits.filter(s => !ids.has(s.instanceId));
                return;
            }
            case "set_task_completed":
                this.completeInstance(this.current(a.id)?.id ?? fail("今天没有执行实例。"), a.completed);
                return this.task(a.id);
            case "list_completed_tasks": return this.completed();
            case "restore_task_instance":
                this.completeInstance(a.instanceId, false);
                return;
            case "reorder_inbox_tasks":
                a.taskIds.forEach((id: string, n: number) => { this.definition(id).inboxSortOrder = n; });
                return;
            case "list_planned_tasks":
                for (const i of this.data.instances)
                    if (i.state === "pending" && i.plannedDay && i.plannedDay < this.today())
                        i.plannedDay = this.today();
                return [...new Set(this.data.instances.filter(i => i.plannedDay === a.date && i.state === "pending").map(i => i.taskId))];
            case "set_planned_task": {
                const i = this.current(a.taskId, a.date ?? a.expectedDate ?? this.today()) ?? fail("所选日期没有任务实例。");
                if (i.state !== "pending")
                    fail("已完成任务不能待安排。");
                if (a.date) {
                    validateDate(a.date);
                    if (this.parts(i.id).length)
                        fail("已有具体时间，无需待安排。");
                }
                if (a.expectedDate && i.plannedDay !== a.expectedDate)
                    fail("待安排日期已改变。");
                i.plannedDay = a.date ?? null;
                return;
            }
            case "list_time_blocks": return this.blocks();
            case "get_time_blocks_for_day": return this.blocks().filter(b => b.startAt < plusDays(a.date, 1) + "T00:00:00" && b.endAt > a.date + "T00:00:00");
            case "get_time_blocks_for_range": return this.blocks().filter(b => b.startAt < plusDays(a.endDate, 1) + "T00:00:00" && b.endAt > a.startDate + "T00:00:00");
            case "create_time_block": return this.schedule(input.taskId, input.startAt, input.endAt, input.kind ?? "focus");
            case "create_scheduled_task": {
                const task = this.create(input);
                const block = this.schedule(task.id, input.startAt, input.endAt, input.kind ?? "focus");
                const rule = input.recurrence?.enabled ? this.setRule({ ...input.recurrence, taskId: task.id }) : null;
                if (input.insertIntoBlockId)
                    this.split(input.insertIntoBlockId, block.id);
                return { task: this.task(task.id), timeBlock: this.block(block.id), scheduleRule: rule };
            }
            case "update_time_block":
                if (input.kind)
                    this.fragment(a.id).kind = validKind(input.kind);
                return input.status ? this.completeFragment(a.id, input.status === "completed") : this.block(a.id);
            case "move_time_block": return this.move(a.id, a.newStart, a.newEnd);
            case "resize_time_block": return this.move(a.id, this.fragment(a.id).startAt, a.newEnd);
            case "delete_time_block":
                this.removeFragment(a.id);
                return;
            case "insert_time_block":
                this.move(a.insertedBlockId, a.insertedStartAt, a.insertedEndAt);
                return this.split(a.targetBlockId, a.insertedBlockId);
            case "merge_split_group": return this.merge(a.groupId);
            case "list_tags": return [...new Set(this.data.tasks.flatMap(t => t.tags))].sort().map(name => ({ id: name, name, color: null }));
            case "list_projects": return this.data.projects.slice().sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN")).map(p => clone(p));
            case "set_task_project": {
                const t = this.definition(input.taskId);
                t.projectId = input.projectId ? this.project(input.projectId).id : this.resolveProject({ projectName: input.projectName });
                t.updatedAt = this.now();
                return this.task(t.id);
            }
            case "set_task_tags":
                this.definition(input.taskId).tags = [...new Set<string>(input.tags.map((t: string) => t.trim()).filter(Boolean))].sort();
                return;
            case "list_tasks_by_day": {
                const ids = new Set(this.blocks().filter(b => b.startAt.startsWith(a.date)).map(b => b.taskId));
                return [...ids].map(id => this.task(id));
            }
            case "get_daily_summary": return this.summary(a.date);
            case "search_schedule": {
                const key = a.keyword.trim().toLowerCase();
                if (!key)
                    return [];
                return this.blocks().filter(b => { const t = this.definition(b.taskId); return `${t.title} ${t.markdownContent} ${t.tags.join(" ")}`.toLowerCase().includes(key); }).sort((a, b) => b.startAt.localeCompare(a.startAt)).slice(a.offset ?? 0, (a.offset ?? 0) + 51);
            }
            case "list_schedule_rules": return this.data.rules.filter(r => !a.taskId || r.taskId === a.taskId).map(r => this.ruleView(r));
            case "create_schedule_rule": return this.setRule(input);
            case "update_schedule_rule": return this.setRule(input, a.id);
            case "delete_schedule_rule":
                this.endSeries(a.id);
                return;
            case "refresh_schedule_rules":
                for (const rule of this.data.rules)
                    this.generate(rule);
                return;
            case "apply_user_schedule_action": {
                const before = clone(this.data);
                this.action(input);
                return this.record("user_action", before, [input]);
            }
            case "prepare_agent_schedule": {
                const changes = input.changes;
                if (!Array.isArray(changes) || !changes.length || changes.length > 40)
                    fail("方案需包含 1 到 40 项变更。");
                const before = clone(this.data);
                try {
                    for (const c of changes) this.change(c);
                } finally {
                    this.data = before;
                }
                const p = { id: this.id(), changes: clone(changes), before: clone(before), at: this.now(), status: "pending" };
                this.proposals.push(p);
                return { id: p.id, changes: p.changes, createdAt: p.at };
            }
            case "apply_agent_schedule": {
                const p = this.proposals.find(p => p.id === a.proposalId) ?? fail("找不到方案。");
                if (p.status === "applied")
                    return { id: p.id, status: "applied", changedCount: p.changes.length };
                if (p.status !== "pending")
                    fail("方案已取消或撤销。");
                if (json(p.before) !== json(this.data))
                    fail("任务已改变，请重新生成方案。");
                for (const c of p.changes)
                    this.change(c);
                const result = this.record("agent", clone(p.before), p.changes, p.id);
                p.status = "applied";
                return result;
            }
            case "cancel_agent_schedule": {
                const p = this.proposals.find(p => p.id === a.proposalId && p.status === "pending") ?? fail("方案已应用或不存在。");
                p.status = "cancelled";
                return;
            }
            case "undo_user_schedule_action":
            case "undo_agent_schedule": {
                const source = command === "undo_agent_schedule" ? "agent" : "user_action", op = this.operations.find(o => o.id === a.operationId && o.source === source) ?? fail("找不到操作。");
                if (op.undone || json(op.after) !== json(this.data))
                    fail("任务已有后续修改，不能覆盖撤销。");
                this.data = clone(op.before);
                op.undone = true;
                const p = this.proposals.find(p => p.id === op.id);
                if (p)
                    p.status = "undone";
                return { id: op.id, status: "undone", changedCount: op.changes.length };
            }
            case "list_reversible_agent_schedules": return this.operations.filter(o => o.source === "agent" && !o.undone && json(o.after) === json(this.data)).map(o => ({ id: o.id, changes: o.changes, appliedAt: o.at }));
            case "list_operation_history": return this.operations.slice().reverse().map(o => ({ id: o.id, source: o.source, summary: o.source === "agent" ? "对话修改任务" : "修改任务", appliedAt: o.at, reversible: !o.undone && json(o.after) === json(this.data) }));
            case "find_free_slots": {
                const start = a.windowStart ?? a.date + "T00:00:00", end = a.windowEnd ?? plusDays(a.date, 1) + "T00:00:00";
                range(start, end);
                let cursor = timestamp(start);
                const slots = [];
                for (const b of this.blocks().filter(b => b.startAt < end && b.endAt > start)) {
                    if (b.startAt > cursor)
                        slots.push({ startAt: cursor, endAt: b.startAt, durationMinutes: (new Date(b.startAt).getTime() - new Date(cursor).getTime()) / 60000 });
                    if (b.endAt > cursor)
                        cursor = b.endAt;
                }
                if (cursor < end)
                    slots.push({ startAt: cursor, endAt: end, durationMinutes: (new Date(end).getTime() - new Date(cursor).getTime()) / 60000 });
                return slots;
            }
            case "get_app_preferences": return this.preferences;
            case "update_app_preferences":
                if (!Number.isInteger(input.defaultDurationMinutes) || input.defaultDurationMinutes < 5 || input.defaultDurationMinutes > 720 || input.defaultDurationMinutes % 5)
                    fail("默认时长无效。");
                validKind(input.defaultTimeBlockKind);
                this.preferences = { ...this.preferences, ...input };
                return this.preferences;
            case "get_dock_icon_hidden": return this.dockHidden;
            case "set_dock_icon_hidden":
                this.dockHidden = a.hidden;
                return a.hidden;
            case "set_agent_api_key":
                if (!a.apiKey)
                    fail("API Key 不能为空。");
                this.preferences.agentLlmApiKeyConfigured = true;
                return;
            case "clear_agent_api_key":
                this.preferences.agentLlmApiKeyConfigured = false;
                return;
            case "get_database_path": return "/mock/timeweave-tasks.db";
            case "backup_database": {
                const path = `/mock/tasks-backup-${this.id()}.db`;
                this.backups[path] = { format: "timeweave-tasks-v2", data: clone(this.data), preferences: clone(this.preferences) };
                return path;
            }
            case "inspect_backup": {
                // The browser mock receives a bare file name from the file
                // picker, while the Tauri build receives a full path.
                const key = Object.keys(this.backups).find(
                    (path) => path === a.path || path.endsWith(`/${a.path}`),
                );
                const backup = key ? this.backups[key] : fail("不是当前任务格式的备份。");
                return { fileName: a.path.split("/").slice(-1)[0], modifiedAt: this.now(), schemaVersion: 2, dataSummary: { taskCount: backup.data.tasks.length, timeBlockCount: backup.data.fragments.length, scheduleRuleCount: backup.data.rules.length, tagCount: new Set(backup.data.tasks.flatMap(t => t.tags)).size, projectCount: backup.data.projects?.length ?? 0 } };
            }
            case "restore_database": {
                const key = Object.keys(this.backups).find(
                    (path) => path === a.path || path.endsWith(`/${a.path}`),
                );
                const backup = key ? this.backups[key] : fail("不是当前任务格式的备份。");
                if (backup.format !== "timeweave-tasks-v1" && backup.format !== "timeweave-tasks-v2")
                    fail("不是当前任务格式的备份。");
                const before = this.dispatch("backup_database", {});
                const restored = clone(backup.data);
                this.data = { ...restored, projects: restored.projects ?? [] };
                this.preferences = clone(backup.preferences);
                this.operations = [];
                this.proposals = [];
                this.sync.enabled = false;
                return before;
            }
            case "get_icloud_status": return this.sync;
            case "set_icloud_enabled":
                if (a.enabled && !this.sync.available)
                    fail(this.sync.reason ?? "iCloud 不可用。");
                this.sync.enabled = a.enabled;
                return this.sync;
            case "sync_now":
                if (!this.sync.enabled)
                    fail("请先开启 iCloud 同步。");
                if (!this.sync.available)
                    fail(this.sync.reason ?? "iCloud 不可用。");
                this.sync.lastSyncedAt = this.now();
                return this.sync;
            case "save_png_file": return;
            case "get_local_agent_status": return [{ id: "claude", installed: false, authenticated: null, version: null, usableInTimeweave: false }, { id: "codex", installed: false, authenticated: null, version: null, usableInTimeweave: false }];
            case "test_agent_connection": return;
            case "parse_agent_intent": return { date: this.today(), durationMinutes: 60, kind: "focus", summary: a.text };
            case "parse_agent_request": return { intent: { date: this.today(), durationMinutes: 60, kind: "focus", summary: a.text }, candidates: this.data.tasks.filter(t => a.text.includes(t.title)).map(t => ({ taskId: t.id, title: t.title, score: 100 })), source: "local", responseText: null, toolCall: null, toolResponse: null };
            case "cancel_agent_request": return true;
            case "list_agent_sessions": return this.sessions;
            case "create_agent_session": {
                const s = { id: this.id(), title: "新对话", engine: a.engine, createdAt: this.now(), updatedAt: this.now(), messageCount: 0 };
                this.sessions.unshift(s);
                return s;
            }
            case "list_agent_messages": return this.messages.filter(m => m.sessionId === a.sessionId);
            case "append_agent_message": {
                const session = this.sessions.find(s => s.id === a.sessionId) ?? fail("找不到对话。");
                const m = { id: this.id(), sessionId: a.sessionId, role: a.role, content: a.content, createdAt: this.now() };
                this.messages.push(m);
                session.messageCount++;
                session.updatedAt = this.now();
                if (a.role === "user" && session.title === "新对话")
                    session.title = a.content.slice(0, 24);
                return m;
            }
            case "delete_agent_session":
                this.sessions = this.sessions.filter(s => s.id !== a.sessionId);
                this.messages = this.messages.filter(m => m.sessionId !== a.sessionId);
                return;
            case "clear_agent_history":
                this.sessions = [];
                this.messages = [];
                this.grants = {};
                return;
            case "list_agent_task_content_access": return this.grants[a.sessionId] ?? [];
            case "set_agent_task_content_access": {
                const current = new Set(this.grants[a.sessionId] ?? []);
                a.enabled ? current.add(a.taskId) : current.delete(a.taskId);
                this.grants[a.sessionId] = [...current];
                return;
            }
            case "plugin:event|listen": return 1;
            case "plugin:event|unlisten":
            case "plugin:event|emit": return;
            default: fail(`mock: 不支持的命令 ${command}`);
        }
    }
}
export function createDemoDomain() { const domain = new TaskDomain(); const titles = ["写产品方案", "开发日程 App", "临时会议", "买咖啡"], priorities = [2, 3, 1, 0]; for (let n = 0; n < 4; n++) {
    const task = domain.create({ title: titles[n], priority: priorities[n], markdownContent: n === 0 ? "# 写产品方案\n\n- [ ] 梳理目标\n- [ ] 确定范围" : "", visibility: n === 2 ? "private" : "shareable" });
    const def = domain.definition(task.id), instance = domain.current(task.id)!;
    def.id = `t${n + 1}`;
    instance.taskId = def.id;
    def.tags = n < 2 ? ["工作"] : [];
    if (n < 3)
        domain.schedule(def.id, dateTimeFromMinutes(domain.today(), [540, 840, 900][n]), dateTimeFromMinutes(domain.today(), [630, 1020, 930][n]), n === 2 ? "meeting" : "focus", `b${n + 1}`);
} return domain; }
