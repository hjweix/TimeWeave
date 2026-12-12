import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CalendarClock, CalendarPlus, CalendarMinus, Check, Inbox as InboxIcon, Circle, RotateCcw, Trash2 } from "lucide-react";
import type { Task } from "../types";
import { useCreateTask, useSetTaskCompleted, useTasks, useCompletedTasks, useRestoreTaskInstance, useUserScheduleAction } from "../hooks/useData";
import { PlusIcon } from "./Icons";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "./ui/ContextMenu";
import { canStartPointerDrag } from "../lib/timeline";
import { reportMutationError } from "../lib/mutationError";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { ScheduleTaskDialog } from "./ScheduleTaskDialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/Tooltip";
import { MotionError, MotionIconSwap, MotionItem, Presence } from "./ui/MotionPresence";
import { QueryErrorState } from "./ui/QueryErrorState";

type InboxTask = Task & {completionInstanceId?:string;completionDate?:string|null;completionFragmentId?:string|null};
const HISTORY_PAGE_SIZE = 20;

export function Inbox({
  open,
  selectedId,
  onSelect,
  onDeleted,
  focusRequest,
  plannedTaskIds,
  onTogglePlanned,
  onUndoableOperation,
  plannedPanel,
}: {
  open: boolean;
  selectedId: string | null;
  onSelect: (id: string, trigger?: HTMLElement, blockId?:string) => void;
  onDeleted?: (id: string) => void;
  /**
   * Bumped by the `⌘N` shortcut. The quick-create field takes focus so the
   * user can type a task straight away.
   */
  focusRequest?: number;
  plannedTaskIds: Set<string>;
  onTogglePlanned: (taskId: string, planned: boolean) => void;
  onUndoableOperation: (id: string) => void;
  plannedPanel: React.ReactNode;
}) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [scheduleTarget, setScheduleTarget] = useState<Task | null>(null);
  const [drawer, setDrawer] = useState<"inbox" | "planned" | "completed">("inbox");
  const showHistory = drawer === "completed";
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE_SIZE);
  const createTask = useCreateTask();
  const tasksQuery = useTasks();
  const historyQuery=useCompletedTasks();
  const restoreInstance=useRestoreTaskInstance();
  const visibleQuery=showHistory?historyQuery:tasksQuery;
  const setCompleted = useSetTaskCompleted();
  const deleteAction = useUserScheduleAction();
  const animateChanges = useRef(false);
  const quickCreateRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef({ inbox: 0, planned: 0, completed: 0 });
  const pendingFocus = useRef(false);
  const nextHistoryRow = useRef<string | null>(null);

  async function removeTask(task: Task) {
    try {
      const result = await deleteAction.mutateAsync({ type: "delete_task", taskId: task.id });
      onUndoableOperation(result.id);
      onDeleted?.(task.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除任务失败，请重试");
    }
  }

  useEffect(() => {
    if (!focusRequest) return;
    pendingFocus.current = true;
    setDrawer("inbox");
    quickCreateRef.current?.focus();
  }, [focusRequest]);

  useLayoutEffect(() => {
    if (!drawer) return;
    if (listRef.current) listRef.current.scrollTop = scrollPositions.current[drawer];
    if (pendingFocus.current) {
      quickCreateRef.current?.focus();
      pendingFocus.current = false;
    }
  }, [drawer, open]);

  useLayoutEffect(() => {
    if (!nextHistoryRow.current) return;
    const row = listRef.current?.querySelector(
      `[data-inbox-drag-area="${CSS.escape(nextHistoryRow.current)}"]`,
    );
    row?.querySelector<HTMLButtonElement>("[data-inbox-task-title]")?.focus();
    nextHistoryRow.current = null;
  }, [historyLimit]);

  useEffect(() => {
    if (!tasksQuery.isSuccess) return;
    const frame = requestAnimationFrame(() => { animateChanges.current = true; });
    return () => cancelAnimationFrame(frame);
  }, [tasksQuery.isSuccess]);

  const active = useMemo<InboxTask[]>(
    () => (tasksQuery.data ?? []).filter((t) => t.unscheduled && t.status === "pending"),
    [tasksQuery.data],
  );
  const done = useMemo<InboxTask[]>(()=> (historyQuery.data??[]).map(entry=>({...entry.task,completionInstanceId:entry.instanceId,completionDate:entry.date,completionFragmentId:entry.fragmentId})),[historyQuery.data]);
  const visibleTasks = showHistory ? done.slice(0, historyLimit) : active;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    setTitle("");
    setError(null);
    try {
      await createTask.mutateAsync({ title: t, status: "pending" });
    } catch (err) {
      setTitle(t);
      setError(err instanceof Error ? err.message : "创建任务失败，请重试");
    }
  }

  return (
    <aside id="task-sidebar" data-inbox-panel aria-label="任务侧栏" aria-busy={tasksQuery.isLoading}
      hidden={!open} inert={!open}
      className={`${open ? "flex" : "hidden"} h-full w-[216px] shrink-0 select-none flex-col border-r border-line bg-inbox-surface`}>
      <h2 className="px-4 pb-2 pt-5 text-sm font-semibold">任务</h2>
      <nav aria-label="任务导航" className="space-y-1 px-3 pb-4">
        {([
          { id: "inbox", label: "收件箱", icon: InboxIcon, count: active.length },
          { id: "planned", label: "待安排", icon: CalendarClock, count: plannedTaskIds.size },
          { id: "completed", label: "已完成", icon: Check, count: done.length },
        ] as const).map(({ id, label, icon: Icon, count }) => (
          <button key={id} type="button" data-static-press data-sidebar-entry={id}
            aria-label={label} aria-pressed={drawer === id} aria-controls="task-sidebar-content"
            onClick={() => setDrawer(id)}
            className={`flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent ${drawer === id ? "bg-raised/70 font-medium text-ink" : "text-ink-muted hover:bg-surface-2"}`}>
            <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" strokeWidth={1.6} />
            <span>{label}</span>
            <span className="ml-auto text-xs font-normal tabular-nums text-ink-muted">{tasksQuery.isLoading ? "…" : count}</span>
          </button>
        ))}
      </nav>
      <div id="task-sidebar-content" aria-label={drawer === "planned" ? "待安排列表" : showHistory ? "已完成列表" : "收件箱列表"}
        data-task-sidebar-content data-category={drawer}
        className="flex min-h-0 flex-1 flex-col border-t border-line/80">
        <div className="px-4 pb-1 pt-4 text-xs font-medium text-ink-muted">{drawer === "planned" ? "待安排" : showHistory ? "已完成" : "收件箱"}</div>
        {drawer === "planned" ? <div ref={listRef} onScroll={(event) => { scrollPositions.current.planned = event.currentTarget.scrollTop; }} className="min-h-0 flex-1 overflow-y-auto">{plannedPanel}</div> : <section aria-label={showHistory ? "已完成任务" : "收件箱任务"} className="flex min-h-0 flex-1 flex-col pt-3">
      {!showHistory && <form onSubmit={submit} className="px-4 pb-3">
        <div className="relative">
          <PlusIcon className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <Input
            ref={quickCreateRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="快速记录一个任务"
            placeholder="快速记录一个任务"
            className="h-10 select-text border-line bg-surface-2/60 pl-9 text-xs shadow-none hover:bg-surface-2 focus:bg-surface"
          />
        </div>
      </form>}
      <Presence>
        {error && (
          <MotionError key="inbox-error">
            <div role="alert" className="px-4 pb-2 text-xs text-danger">{error}</div>
          </MotionError>
        )}
      </Presence>

      <div key={showHistory ? "history" : "active"} ref={listRef} onScroll={(event) => {
        if (drawer) scrollPositions.current[drawer] = event.currentTarget.scrollTop;
      }} className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        {visibleQuery.isError ? (
          <QueryErrorState
            message="任务暂时无法加载。"
            isRetrying={visibleQuery.isFetching}
            onRetry={() => visibleQuery.refetch()}
          />
        ) : visibleQuery.isLoading ? (
          <div className="px-3 py-6 text-sm text-ink-faint">加载中…</div>
        ) : visibleTasks.length === 0 ? (
          <div className="px-3 py-6 text-sm text-ink-faint">
            {showHistory ? "还没有已完成任务。" : "没有未完成任务。可以在上方快速记录。"}
          </div>
        ) : (
          <>
            <SortableContext items={visibleTasks.map((task) => `task-${task.completionInstanceId??task.id}`)} strategy={verticalListSortingStrategy}>
              <Presence>
                {visibleTasks.map((task) => (
                  <InboxRow
                    key={task.completionInstanceId??task.id}
                    task={task}
                    selected={task.id === selectedId}
                    group={showHistory ? "completed" : "active"}
                    animateOnMount={!showHistory && animateChanges.current}
                    onSelect={onSelect}
                    onToggle={(done) => task.completionInstanceId
                      ? restoreInstance.mutate(task.completionInstanceId,{onError:error=>reportMutationError(error,"恢复任务失败")})
                      : setCompleted.mutate(
                        { id: task.id, completed: done },
                        {
                          onError: (error) =>
                            reportMutationError(error, "更新任务状态失败"),
                        },
                      )
                    }
                    onDelete={() => void removeTask(task)}
                    onSchedule={() => setScheduleTarget(task)}
                    planned={plannedTaskIds.has(task.id)}
                    onTogglePlanned={() => onTogglePlanned(task.id, !plannedTaskIds.has(task.id))}
                  />
                ))}
              </Presence>
            </SortableContext>
          </>
        )}
      </div>
      {showHistory ? historyLimit < done.length && (
        <div className="border-t border-line px-4 py-2">
          <Button variant="ghost" size="sm" className="w-full" onClick={() => {
            nextHistoryRow.current = done[historyLimit]?.completionInstanceId ?? done[historyLimit]?.id ?? null;
            setHistoryLimit((limit) => limit + HISTORY_PAGE_SIZE);
          }}>
            加载更多（{visibleTasks.length}/{done.length}）
          </Button>
        </div>
      ) : null}
      </section>}
      </div>
      <ScheduleTaskDialog
        task={scheduleTarget}
        open={!!scheduleTarget}
        onOpenChange={(open) => !open && setScheduleTarget(null)}
        onUndoableOperation={onUndoableOperation}
      />
    </aside>
  );
}

function InboxRow({
  task,
  selected,
  group,
  animateOnMount,
  onSelect,
  onToggle,
  onDelete,
  onSchedule,
  planned,
  onTogglePlanned,
}: {
  task: InboxTask;
  selected: boolean;
  group: "active" | "completed";
  animateOnMount: boolean;
  onSelect: (id: string, trigger?: HTMLElement, blockId?:string) => void;
  onToggle: (done: boolean) => void;
  onDelete: () => void;
  onSchedule: () => void;
  planned: boolean;
  onTogglePlanned: () => void;
}) {
  const { listeners, setNodeRef, isDragging } = useSortable({
    id: `task-${task.completionInstanceId??task.id}`,
    data: { zone: "inbox", group, taskId: task.id, taskTitle: task.title },
    disabled:group === "completed",
  });

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <MotionItem
          ref={setNodeRef}
          data-inbox-drag-area={task.completionInstanceId??task.id}
          initial={animateOnMount ? "hidden" : false}
          onPointerDown={(event) => {
            if (!canStartPointerDrag(event.button, event.isPrimary)) return;
            const target = event.target as HTMLElement;
            if (target.closest("button") && !target.closest("[data-inbox-task-title]")) return;
            listeners?.onPointerDown?.(event);
          }}
          onContextMenu={(event) => {
            event.stopPropagation();
            window.getSelection()?.removeAllRanges();
          }}
          className={`group flex cursor-grab select-none items-center gap-1 rounded-md px-1 text-[13px] outline-none transition-[background-color,color,box-shadow,opacity] active:cursor-grabbing ${
            selected ? "bg-surface text-ink" : "text-ink-muted hover:bg-surface hover:text-ink"
          } ${isDragging ? "opacity-40" : ""}`}
        >
      <Button
        variant="ghost"
        size="iconSm"
        staticPress
        onClick={(e) => {
          e.stopPropagation();
          onToggle(task.status !== "completed");
        }}
        className={`h-10 w-10 shrink-0 ${
          task.status === "completed"
            ? "text-success hover:bg-success/10"
            : "text-ink-faint hover:bg-surface-2 hover:text-ink-muted"
        }`}
        title={task.status === "completed" ? "恢复为未完成任务" : "完成任务"}
        aria-label={task.status === "completed" ? "恢复为未完成任务" : "完成任务"}
      >
        <MotionIconSwap stateKey={task.status === "completed" ? "completed" : "active"}>
          {task.status === "completed" ? <Check className="h-4 w-4" strokeWidth={2.5} /> : <Circle className="h-4 w-4" strokeWidth={1.8} />}
        </MotionIconSwap>
      </Button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-inbox-task-title
            aria-label={`打开任务“${task.title}”`}
            onClick={(event) => onSelect(task.id, event.currentTarget, task.completionFragmentId??undefined)}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <span className={`min-w-0 flex-1 truncate ${task.status === "completed" ? "line-through opacity-60" : ""}`}>
              {task.title}
              {task.completionDate&&<span className="ml-2 text-[10px] text-ink-faint">{task.completionDate}</span>}
            </span>
            {task.project && (
              <span data-inbox-project={task.id} title={task.project.name} className="max-w-20 shrink-0 truncate rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-muted">
                {task.project.name}
              </span>
            )}
            {task.tags.length > 0 && (
              <span className="max-w-16 shrink-0 truncate text-[11px] text-ink-faint">
                {task.tags[0]}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent>{task.title}</TooltipContent>
      </Tooltip>
      {group === "active" && (
        <Button variant="ghost" size="iconSm" staticPress
          className="h-10 w-8 shrink-0 text-ink-muted [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
          aria-label={`安排任务“${task.title}”`} title="安排任务" onClick={onSchedule}>
          <CalendarClock className="size-4" aria-hidden="true" />
        </Button>
      )}
        </MotionItem>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={(event) => event.preventDefault()}>
        {group === "active" && <ContextMenuItem onSelect={onTogglePlanned}>
          {planned ? <CalendarMinus className="h-4 w-4 text-accent" /> : <CalendarPlus className="h-4 w-4 text-accent" />}
          {planned ? "移出待安排" : "加入待安排"}
        </ContextMenuItem>}
        <ContextMenuItem onSelect={onSchedule}>
          <CalendarClock className="h-4 w-4 text-accent" />
          安排任务
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => onToggle(task.status !== "completed")}>
          {task.status === "completed" ? <RotateCcw className="h-4 w-4 text-ink-faint" /> : <Check className="h-4 w-4 text-success" />}
          {task.status === "completed" ? "恢复为待办" : "标记任务完成"}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem danger onSelect={onDelete}>
          <Trash2 className="h-4 w-4" />
          删除任务
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
