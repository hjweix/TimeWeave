import { useState } from "react";
import type { Task, TimeBlock } from "../types";
import { formatClock } from "../lib/time";
import { formatOverdueDuration, overdueMinutes } from "../lib/dateTime";
import { useUserScheduleAction } from "../hooks/useData";
import { Button } from "./ui/Button";
import { ViewStatus } from "./ui/ViewStatus";

const KIND_LABELS: Record<TimeBlock["kind"], string> = {
  focus: "专注", meeting: "会议", interruption: "中断", break: "休息", routine: "日常",
};

export function ScheduleListView({ date, blocks, tasks, filtered, hasUnfilteredBlocks, onSelectTask, onUndoableOperation, onOpenReview }: {
  date: string;
  blocks: TimeBlock[];
  tasks: Task[];
  filtered: boolean;
  hasUnfilteredBlocks: boolean;
  onSelectTask: (id: string, trigger?: HTMLElement, blockId?: string) => void;
  onUndoableOperation: (id: string) => void;
  onOpenReview: () => void;
}) {
  const action = useUserScheduleAction();
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const groups = [
    { name: "未完成安排", items: blocks.filter((block) => block.status === "planned") },
    { name: "已完成安排", items: blocks.filter((block) => block.status === "completed") },
    { name: "已取消安排", items: blocks.filter((block) => block.status === "cancelled") },
  ];
  async function toggleBlock(block: TimeBlock) {
    try {
      const result = await action.mutateAsync({ type: "complete", blockId: block.id, status: block.status === "completed" ? "planned" : "completed" });
      onUndoableOperation(result.id);
      setError(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }
  return <section data-schedule-list className="min-w-0 flex-1 overflow-y-auto bg-bg px-4 py-5" aria-label={`${date} 日程列表`}>
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center justify-between"><div><h2 className="text-base font-semibold text-ink">当日日程</h2><p className="mt-1 text-xs text-ink-muted">{date} · 每次安排单独显示</p></div><Button variant="ghost" size="xs" onClick={onOpenReview}>回顾</Button></div>
      {error && <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">操作失败：{error}</div>}
      {blocks.length === 0 && <ViewStatus>{filtered && hasUnfilteredBlocks ? "没有符合筛选条件的安排" : "这一天还没有安排"}</ViewStatus>}
      {groups.map(({ name, items }) => items.length > 0 && <section key={name}>
        <h3 className="mb-2 text-xs font-medium text-ink-muted">{name} · {items.length}</h3>
        <div className="space-y-2">{items.map((block) => {
          const task = byId.get(block.taskId);
          const actionLabel = block.status === "completed" ? "恢复本次安排" : "完成本次安排";
          const overdue = block.status === "planned" ? overdueMinutes(block.endAt, new Date()) : 0;
          return <div key={block.id} data-schedule-list-item={block.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
            {block.status !== "cancelled" && <Button variant="ghost" size="xs" disabled={action.isPending} onClick={() => void toggleBlock(block)} aria-label={`${actionLabel}“${block.taskTitle}”`}>{actionLabel}</Button>}
            <button type="button" title={block.taskTitle} onClick={(event) => onSelectTask(block.taskId, event.currentTarget, block.id)} className="min-w-0 flex-1 truncate text-left text-sm font-medium text-ink hover:text-accent focus-visible:outline-2 focus-visible:outline-accent">{block.taskTitle}</button>
            {block.project && <span data-schedule-project={block.id} title={block.project.name} className="max-w-32 shrink-0 truncate rounded bg-surface-2 px-1.5 py-1 text-xs text-ink-muted">{block.project.name}</span>}
            <span className="whitespace-nowrap text-xs tabular-nums text-ink-muted">{formatClock(block.startAt)}–{formatClock(block.endAt)}</span>
            <span className="rounded bg-surface-2 px-1.5 py-1 text-xs text-ink-muted">{KIND_LABELS[block.kind]}</span>
            {task?.tags.map((tag) => <span key={tag} className="max-w-32 truncate rounded bg-accent/10 px-1.5 py-1 text-xs text-accent" title={tag}>{tag}</span>)}
            {task?.status === "completed" && <span className="text-xs text-success">任务已完成</span>}
            {overdue > 0 && <span className="rounded bg-danger/10 px-1.5 py-1 text-xs text-danger">延期 {formatOverdueDuration(overdue)}</span>}
          </div>;
        })}</div>
      </section>)}
    </div>
  </section>;
}
