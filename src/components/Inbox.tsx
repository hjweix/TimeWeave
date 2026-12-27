import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useDraggable } from "@dnd-kit/core";
import { ArrowRight, CalendarClock, CalendarPlus, CalendarMinus, Check, ChevronDown, ChevronRight, History, Inbox as InboxIcon, Circle, RotateCcw, Trash2 } from "lucide-react";
import type { Task, TimeBlock } from "../types";
import type { CarryoverResult } from "../lib/carryover";
import { durationMinutes, dateOfDateTime, todayStr } from "../lib/time";
import { BrandMark } from "./BrandMark";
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
import { ViewStatus } from "./ui/ViewStatus";
import { ProjectDot } from "./ui/ProjectDot";
import { useProjects } from "../hooks/useData";

type InboxTask = Task & {completionInstanceId?:string;completionDate?:string|null;completionFragmentId?:string|null};
const HISTORY_PAGE_SIZE = 20;
const projectNavKey = "timeweave.projectsOpen";

export function Inbox({
  onTrial,
  onTrialTask,
  carryover,
  onCarryoverSelect,
  onCarryoverComplete,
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
  onTrial?: (source: "inbox" | "planned") => void;
  onTrialTask?: (taskId: string) => void;
  carryover?: CarryoverResult;
  onCarryoverSelect?: (block: TimeBlock, trigger: HTMLElement) => void;
  onCarryoverComplete?: (block: TimeBlock) => void;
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
  const [drawer, setDrawer] = useState<"inbox" | "planned" | "completed" | "carryover">("inbox");
  const showHistory = drawer === "completed";
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE_SIZE);
  const createTask = useCreateTask();
  const tasksQuery = useTasks();
  const projectsQuery = useProjects();
  const [projectSelection, setProjectSelection] = useState<{ id: string | null } | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(() => {
    try { return localStorage.getItem(projectNavKey) === "true"; }
    catch { return false; }
  });
  function toggleProjects() {
    setProjectsOpen(!projectsOpen);
    try { localStorage.setItem(projectNavKey, String(!projectsOpen)); }
    catch { /* Keep the choice for this window when storage is unavailable. */ }
  }
  const projects = projectsQuery.data ?? [];
  const project = projectSelection?.id == null ? undefined : projects.find(({ id }) => id === projectSelection.id);
  const browsingProject = projectSelection !== null && (projectSelection.id === null || project !== undefined);
  const projectName = project?.name ?? "未归类";
  const projectTasks = browsingProject
    ? (tasksQuery.data ?? []).filter((task) => (task.project?.id ?? null) === projectSelection.id)
    : [];
  const projectTaskCounts = useMemo(() => {
    const counts = new Map<string | null, number>();
    for (const task of tasksQuery.data ?? []) {
      const projectId = task.project?.id ?? null;
      counts.set(projectId, (counts.get(projectId) ?? 0) + 1);
    }
    return counts;
  }, [tasksQuery.data]);
  const historyQuery=useCompletedTasks();
  const restoreInstance=useRestoreTaskInstance();
  const visibleQuery=showHistory?historyQuery:tasksQuery;
  const setCompleted = useSetTaskCompleted();
  const deleteAction = useUserScheduleAction();
  const animateChanges = useRef(false);
  const quickCreateRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef({ inbox: 0, planned: 0, completed: 0, carryover: 0 });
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
    setProjectSelection(null);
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
  }, [drawer, open, browsingProject]);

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
      className={`${open ? "flex" : "hidden"} h-full min-h-0 w-[224px] min-[1100px]:w-[244px] shrink-0 select-none flex-col overflow-hidden border-r border-line bg-inbox-surface`}>
      <h2 className="px-5 pb-2 pt-4 text-sm font-semibold">任务</h2>
      <nav aria-label="任务导航" className="shrink-0 space-y-1 px-3 pb-3">
        {([
          { id: "inbox", label: "收件箱", icon: InboxIcon, count: active.length },
          { id: "planned", label: "待安排", icon: CalendarClock, count: plannedTaskIds.size },
          { id: "completed", label: "已完成", icon: Check, count: done.length },
          { id: "carryover", label: "遗留事项", icon: History, count: carryover?.totalCount ?? 0 },
        ] as const).map(({ id, label, icon: Icon, count }) => (
          <button key={id} type="button" data-static-press data-sidebar-entry={id}
            aria-label={label} aria-pressed={!browsingProject && drawer === id} aria-controls="task-sidebar-content"
            onClick={() => { setProjectSelection(null); setDrawer(id); }}
            className={`flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent ${!browsingProject && drawer === id ? "bg-accent/10 font-semibold text-accent" : "text-ink-muted hover:bg-surface-2"}`}>
            <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" strokeWidth={1.6} />
            <span>{label}</span>
            <span className="ml-auto text-xs font-normal tabular-nums text-ink-muted">{tasksQuery.isLoading ? "…" : count}</span>
          </button>
        ))}
      </nav>
      <nav aria-label="项目导航" className="max-h-[30%] min-h-10 shrink overflow-y-auto border-t border-line/80 px-3 py-1">
        <button type="button" aria-label="项目" aria-expanded={projectsOpen} aria-controls="task-sidebar-projects" onClick={toggleProjects} className="flex min-h-10 w-full items-center gap-1 rounded-md px-2.5 text-xs font-medium text-ink-muted hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent">
          {projectsOpen ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />} 项目
        </button>
        <div id="task-sidebar-projects" hidden={!projectsOpen}>
        {[{ id: null, name: "未归类" }, ...projects].map(({ id, name }) => (
          <button key={id ?? "unassigned"} type="button"
            aria-label={name}
            aria-pressed={browsingProject && projectSelection.id === id}
            aria-controls="task-sidebar-content" title={name}
            onClick={() => setProjectSelection({ id })}
            className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm text-ink-muted hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent aria-pressed:bg-raised/70 aria-pressed:font-medium aria-pressed:text-ink">
            {id && <ProjectDot id={id} />}
            <span className="truncate">{name}</span>
            <span className="ml-auto shrink-0 text-xs tabular-nums text-ink-muted">
              {tasksQuery.isLoading ? "…" : projectTaskCounts.get(id) ?? 0}
            </span>
          </button>
        ))}
        {projectsQuery.isError && <QueryErrorState message="项目暂时无法加载。" isRetrying={projectsQuery.isFetching} onRetry={() => projectsQuery.refetch()} />}
        </div>
      </nav>
      {browsingProject ? (
        <section id="task-sidebar-content" key={projectSelection.id ?? "unassigned"} aria-label={`${projectName}项目任务`} className="flex min-h-0 flex-1 flex-col border-t border-line/80">
          <h3 className="truncate px-4 py-3 text-xs font-medium text-ink-muted" title={projectName}>{projectName} · {projectTasks.length}</h3>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
            {tasksQuery.isError ? (
              <QueryErrorState message="任务暂时无法加载。" isRetrying={tasksQuery.isFetching} onRetry={() => tasksQuery.refetch()} />
            ) : tasksQuery.isLoading ? <ViewStatus loading>加载中…</ViewStatus>
              : projectTasks.length === 0 ? <ViewStatus>此项目暂无任务。</ViewStatus>
              : projectTasks.map((task) => (
                <button key={task.id} type="button" aria-current={task.id === selectedId ? "true" : undefined}
                  onClick={(event) => onSelect(task.id, event.currentTarget)} title={task.title}
                  className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent aria-current:bg-raised/70">
                  {task.status === "completed" ? <Check aria-hidden="true" className="size-4 shrink-0" /> : <Circle aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />}
                  <span className="truncate">{task.title}</span>
                </button>
              ))}
          </div>
        </section>
      ) : (
      <div id="task-sidebar-content" aria-label={drawer === "carryover" ? "遗留事项列表" : drawer === "planned" ? "待安排列表" : showHistory ? "已完成列表" : "收件箱列表"}
        data-task-sidebar-content data-category={drawer}
        className="flex min-h-0 flex-1 flex-col border-t border-line/80">
        <div className="flex items-center justify-between px-4 pb-1 pt-4 text-xs font-medium text-ink-muted">
          {drawer === "carryover" ? "遗留事项" : drawer === "planned" ? "待安排" : showHistory ? "已完成" : "收件箱"}
          {onTrial && (drawer === "inbox" || drawer === "planned") && <Button size="xs" variant="ghost" className="text-break-block-ink"
            onClick={() => onTrial(drawer)}>试排</Button>}
        </div>
        {drawer === "carryover" ? <div ref={listRef} onScroll={(event) => { scrollPositions.current.carryover = event.currentTarget.scrollTop; }} className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
          {carryover?.groups.length ? carryover.groups.map(group => <section className="mb-3" key={group.date}>
            <h3 className="px-2 py-2 text-xs font-medium text-ink-muted tabular-nums">{group.date}</h3>
            {group.items.map(item => <SidebarCarryoverRow key={item.id} item={item} onSelect={onCarryoverSelect} onComplete={onCarryoverComplete} />)}
          </section>) : <ViewStatus icon={History}>暂无遗留事项。</ViewStatus>}
        </div> : drawer === "planned" ? <div ref={listRef} onScroll={(event) => { scrollPositions.current.planned = event.currentTarget.scrollTop; }} className="min-h-0 flex-1 overflow-y-auto">{plannedPanel}</div> : <section aria-label={showHistory ? "已完成任务" : "收件箱任务"} className="flex min-h-0 flex-1 flex-col pt-3">
      {!showHistory && <form data-sidebar-quick-add onSubmit={submit} className="order-last shrink-0 px-4 pt-2 pb-3">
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
      }} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 min-[1100px]:px-3">
        {visibleQuery.isError ? (
          <QueryErrorState
            message="任务暂时无法加载。"
            isRetrying={visibleQuery.isFetching}
            onRetry={() => visibleQuery.refetch()}
          />
        ) : visibleQuery.isLoading ? (
          <ViewStatus loading>加载中…</ViewStatus>
        ) : visibleTasks.length === 0 ? (
          <ViewStatus icon={showHistory ? Check : InboxIcon}>
              {showHistory ? "还没有已完成任务。" : "没有未完成任务。可以在下方快速记录。"}
          </ViewStatus>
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
                    onTrial={onTrialTask ? () => onTrialTask(task.id) : undefined}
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
      )}
      <div data-sidebar-brand className="mt-auto flex shrink-0 items-center gap-2.5 border-t border-line/70 px-4 py-3" aria-label="TimeWeave">
        <BrandMark size={24} />
        <span className="text-xs font-semibold tracking-tight text-ink-muted">TimeWeave</span>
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
  onTrial,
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
  onTrial?: () => void;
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
          className={`group flex cursor-grab select-none items-center min-[1100px]:gap-0.5 rounded-xl border border-transparent px-1 py-1 text-[13px] outline-none transition-[background-color,color,box-shadow,opacity] active:cursor-grabbing ${
            selected ? "border-line bg-surface text-ink shadow-sm" : "text-ink-muted hover:border-line/60 hover:bg-surface hover:text-ink"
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
            className="min-w-0 flex-1 rounded-md py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <span className={`line-clamp-2 text-balance break-words leading-[18px] ${task.status === "completed" ? "line-through opacity-60" : "font-medium text-ink"}`}>
              {task.title}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] leading-4 text-ink-muted empty:hidden">
              {task.completionDate && <span className="tabular-nums">{task.completionDate}</span>}
              {task.project && (
                <span data-inbox-project={task.id} title={task.project.name} className="flex min-w-0 max-w-full flex-1 basis-12 items-center gap-1.5">
                  <ProjectDot id={task.project.id} />
                  <span className="truncate">{task.project.name}</span>
                </span>
              )}
              {task.tags.length > 0 && (
                <span title={task.tags[0]} className="min-w-0 max-w-full flex-1 basis-10 truncate">
                  #{task.tags[0]}
                </span>
              )}
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{task.title}</TooltipContent>
      </Tooltip>
      {group === "active" && (
        <>
          <Button variant="ghost" size="iconSm" staticPress
            className="h-10 w-7 shrink-0 text-ink-muted [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
            aria-label={`安排任务“${task.title}”`} title="安排任务" onClick={onSchedule}>
            <CalendarClock className="size-4" aria-hidden="true" />
          </Button>
          {onTrial && <Button variant="ghost" size="iconSm" staticPress
            className="h-10 w-8 shrink-0 text-break-block-ink hover:bg-break-block"
            aria-label={`试排任务“${task.title}”`} title="试排任务" onClick={onTrial}>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>}
        </>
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
        {group === "active" && onTrial && <ContextMenuItem onSelect={onTrial}><ArrowRight className="h-4 w-4 text-accent" />试排任务</ContextMenuItem>}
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

function SidebarCarryoverRow({ item, onSelect, onComplete }: {
  item: TimeBlock;
  onSelect?: (block: TimeBlock, trigger: HTMLElement) => void;
  onComplete?: (block: TimeBlock) => void;
}) {
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: `sidebar-carryover-${item.id}`,
    data: { zone: "carryover", blockId: item.id, taskId: item.taskId, taskTitle: item.taskTitle, durationMinutes: durationMinutes(item.startAt, item.endAt) },
  });
  const overdueDays = Math.max(1, Math.round((Date.parse(`${todayStr()}T00:00:00`) - Date.parse(`${dateOfDateTime(item.startAt)}T00:00:00`)) / 86_400_000));
  return <div ref={setNodeRef} data-sidebar-carryover-item={item.id}
    onPointerDown={event => {
      if (canStartPointerDrag(event.button, event.isPrimary) && !(event.target as HTMLElement).closest("[data-sidebar-carryover-complete]")) listeners?.onPointerDown?.(event);
    }}
    className={`flex cursor-grab items-center gap-1 rounded-lg py-1 text-xs hover:bg-surface ${isDragging ? "opacity-40" : ""}`}>
    <button type="button" data-sidebar-carryover-complete={item.id} disabled={!onComplete}
      aria-label={`完成遗留事项“${item.taskTitle}”`}
      title="完成本次安排" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-faint hover:text-accent focus-visible:ring-2 focus-visible:ring-accent"
      onClick={() => onComplete?.(item)}><Circle size={16} /></button>
    <button type="button" aria-label={`查看遗留事项“${item.taskTitle}”`} onClick={event => onSelect?.(item, event.currentTarget)}
      className="min-w-0 flex-1 rounded-md py-1 text-left focus-visible:ring-2 focus-visible:ring-accent">
      <span className="line-clamp-2 break-words text-sm text-ink">{item.taskTitle}</span>
      <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[10px] text-ink-muted tabular-nums">
        <span>{item.startAt.slice(11,16)}–{item.endAt.slice(11,16)}</span>
        <span className="text-danger">延期 {overdueDays} 天</span>
      </span>
    </button>
  </div>;
}
