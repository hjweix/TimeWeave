import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CrossWindowRefresh } from "./components/CrossWindowRefresh";
import { ScheduleSearch } from "./components/ScheduleSearch";
import type { TimeBlock } from "./types";
import { api } from "./api";
import { Inbox } from "./components/Inbox";
import { Timeline } from "./components/Timeline";
import { MonthView } from "./components/MonthView";
import { QuadrantView } from "./components/QuadrantView";
import { AgentOverlays, AppViewShell } from "./components/AppViewShell";
import {
  useUserScheduleAction,
  useUndoUserScheduleAction,
  useReorderInboxTasks,
  useTasks,
  useTimeBlocksForDates,
  useAllTimeBlocks,
  usePlannedTasks,
  useSetPlannedTask,
  useUpdateTask,
  qk,
} from "./hooks/useData";
import { addDays, dateTimeFromMinutes, mondayOf, todayStr } from "./lib/time";
import { PlannedTasksPanel } from "./components/PlannedTasksPanel";
import { shiftPeriod } from "./lib/time";
import { reportMutationError } from "./lib/mutationError";
import { useGlobalShortcuts } from "./hooks/useGlobalShortcuts";
import type { ShortcutId } from "./lib/shortcuts";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { ScheduleListView } from "./components/ScheduleListView";
import { DEFAULT_SCHEDULE_FILTER, selectScheduleBlocks, type ScheduleFilter, type ScheduleSort } from "./lib/scheduleView";
import { busyDatesFromBlocks } from "./lib/busyDates";
import { TooltipProvider } from "./components/ui/Tooltip";
import { toast, Toaster } from "sonner";
import { AppTopBar, WorkspaceHeading } from "./components/AppTopBar";
import { QueryErrorState } from "./components/ui/QueryErrorState";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { useWorkspaceDragDrop } from "./hooks/useWorkspaceDragDrop";
import { useTaskInspector } from "./hooks/useTaskInspector";
import { useAppUpdates } from "./hooks/useAppUpdates";
import { useSchedulePreviewCoordinator } from "./hooks/useSchedulePreviewCoordinator";
import { clampInspectorWidth, DEFAULT_INSPECTOR_WIDTH } from "./components/InspectorResizeHandle";
import { useThemePreference } from "./lib/theme";

type View = "timeline" | "review" | "settings";
type GridMode = "day" | "3day" | "week" | "month";

const TaskDetail = lazy(() =>
  import("./components/TaskDetail").then((module) => ({
    default: module.TaskDetail,
  })),
);
const DailyReview = lazy(() =>
  import("./components/DailyReview").then((module) => ({
    default: module.DailyReview,
  })),
);
const Settings = lazy(() =>
  import("./components/Settings").then((module) => ({
    default: module.Settings,
  })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AppShell({
  onToggleShortcutHelp,
}: {
  onToggleShortcutHelp: () => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );
  const [view, setView] = useState<View>("timeline");
  const [selectedDate, setSelectedDate] = useState(todayStr());
  const [gridMode, setGridMode] = useState<GridMode>("day");
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTargetId, setSearchTargetId] = useState<string | null>(null);
  const [undoableOperationId, setUndoableOperationId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [newScheduleRequested, setNewScheduleRequested] = useState(false);
  const [inboxFocusRequest, setInboxFocusRequest] = useState(0);
  const [scheduleFilter, setScheduleFilter] = useState<ScheduleFilter>(DEFAULT_SCHEDULE_FILTER);
  const [scheduleSort, setScheduleSort] = useState<ScheduleSort>("time");
  const [listView, setListView] = useState(false);
  const [quadrantView, setQuadrantView] = useState(false);
  const [inspectorWidth, setInspectorWidth] = useState(() => {
    if (typeof window === "undefined") return DEFAULT_INSPECTOR_WIDTH;
    const stored = window.localStorage.getItem("timeweave.inspectorWidth");
    return stored ? clampInspectorWidth(Number(stored)) : DEFAULT_INSPECTOR_WIDTH;
  });
  const handleInspectorWidthChange = useCallback((width: number) => {
    const next = clampInspectorWidth(width);
    setInspectorWidth(next);
    try {
      window.localStorage.setItem("timeweave.inspectorWidth", String(next));
    } catch {
      // 忽略隐私模式等写入失败
    }
  }, []);
  const [filterNow, setFilterNow] = useState(() => new Date());
  const lastLocalTodayRef = useRef(todayStr());
  const dragPointerRef = useRef<{ clientX: number; clientY: number } | null>(
    null,
  );
  useEffect(() => {
    function trackPointer(event: PointerEvent) {
      if (!event.isPrimary) return;
      dragPointerRef.current = { clientX: event.clientX, clientY: event.clientY };
    }
    // Capture the release before dnd-kit's document listener finalizes the drop.
    window.addEventListener("pointerdown", trackPointer, true);
    window.addEventListener("pointermove", trackPointer, true);
    window.addEventListener("pointerup", trackPointer, true);
    return () => {
      window.removeEventListener("pointerdown", trackPointer, true);
      window.removeEventListener("pointermove", trackPointer, true);
      window.removeEventListener("pointerup", trackPointer, true);
    };
  }, []);
  const draftFlusherRef = useRef<(() => Promise<void>) | null>(null);

  // The sync background loop already runs every few seconds, so a window
  // focus did not need to trigger another full-database fingerprint. Only the
  // very first sync is requested here, to push the local snapshot promptly
  // after launch.
  useEffect(() => {
    if (!(window as any).__TAURI_INTERNALS__) return;
    api.syncNow().catch(() => undefined);
  }, []);

  const dates =
    gridMode === "day"
      ? [selectedDate]
      : gridMode === "3day"
        ? [selectedDate, addDays(selectedDate, 1), addDays(selectedDate, 2)]
        : Array.from({ length: 7 }, (_, index) =>
            addDays(mondayOf(selectedDate), index),
          );

  const blocksQuery = useTimeBlocksForDates(dates);
  const blocks = blocksQuery.data;
  const animateTimelineChanges = useRef(false);
  const {
    selectedTaskId,
    detailTask,
    openTaskDetail,
    detailBlockId,
    closeTaskDetail,
    clearTaskDetail,
    taskQuery: inspectorQuery,
  } = useTaskInspector({ enabled: view === "timeline", beforeTaskChange: async () => { await draftFlusherRef.current?.(); } });
  const scheduleAction = useUserScheduleAction();
  const undoScheduleAction = useUndoUserScheduleAction();
  const reorderInboxTasks = useReorderInboxTasks();
  const updateTask = useUpdateTask();
  const tasksQuery = useTasks();
  const plannedQuery = usePlannedTasks(selectedDate);
  const setPlanned = useSetPlannedTask();
  const plannedIds = new Set(plannedQuery.data ?? []);
  function togglePlanned(taskId: string, planned: boolean) {
    setPlanned.mutate({ taskId, date: planned ? selectedDate : null, expectedDate: planned ? undefined : selectedDate }, { onError: (error) => { reportMutationError(error, "更新待安排失败"); void plannedQuery.refetch(); } });
  }
  async function schedulePlanned(taskId: string, time: string) {
    const [hours, minutes] = time.split(":").map(Number);
    const start = hours * 60 + minutes;
    if (!Number.isFinite(start) || start < 0 || start + 60 > 1439) { toast.error("请选择 23:00 前的开始时间"); return; }
    try {
      const result = await scheduleAction.mutateAsync({ type: "create_planned", taskId, startAt: dateTimeFromMinutes(selectedDate, start), endAt: dateTimeFromMinutes(selectedDate, start + 60), kind: "focus" });
      setUndoableOperationId(result.id);
    } catch (error) { reportMutationError(error, "安排任务失败"); }
  }
  const filteredBlocks = selectScheduleBlocks(blocks ?? [], tasksQuery.data ?? [], scheduleFilter, "time", filterNow);
  const filterActive = scheduleFilter.completion !== "all" || scheduleFilter.overdueOnly || scheduleFilter.tag !== null;
  const visibleBlockIds = new Set(filteredBlocks.map((block) => block.id));
  const availableTags = [...new Set((tasksQuery.data ?? []).flatMap((task) => task.tags))].sort();

  // The date picker marks the days that already carry scheduled work, so the
  // user can tell a busy day from a free one before jumping to it.
  const allBlocksQuery = useAllTimeBlocks();
  const busyDates = useMemo(
    () => busyDatesFromBlocks(allBlocksQuery.data ?? []),
    [allBlocksQuery.data],
  );

  useEffect(() => {
    const id = window.setInterval(() => setFilterNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const currentToday = todayStr();
    const previousToday = lastLocalTodayRef.current;
    if (currentToday !== previousToday) {
      setSelectedDate((date) => date === previousToday ? currentToday : date);
      lastLocalTodayRef.current = currentToday;
    }
  }, [filterNow]);

  useEffect(() => {
    if (!searchTargetId && !blocksQuery.isLoading && !blocksQuery.isError && selectedBlockId && !visibleBlockIds.has(selectedBlockId)) setSelectedBlockId(null);
  }, [blocksQuery.isLoading, blocksQuery.isError, selectedBlockId, searchTargetId, filteredBlocks.map((block) => block.id).join("|")]);

  async function selectSearchResult(result: Pick<TimeBlock, "id" | "startAt" | "endAt" | "taskTitle" | "status">) {
    const date = result.startAt.slice(0, 10);
    const fresh = await api.getTimeBlocksForDay(date);
    if (!fresh.some((block) => block.id === result.id && block.startAt === result.startAt && block.endAt === result.endAt && block.taskTitle === result.taskTitle && block.status === result.status)) throw new Error("日程已变更");
    queryClient.setQueryData(qk.blocks(date), fresh);
    setSelectedBlockId(null);
    setSearchTargetId(result.id);
    setScheduleFilter(DEFAULT_SCHEDULE_FILTER);
    setListView(false);
    setQuadrantView(false);
    setGridMode("day");
    setSelectedDate(date);
    setView("timeline");
  }

  async function undoLastScheduleAction() {
    const operationId = undoableOperationId;
    if (!operationId || undoScheduleAction.isPending) return;
    try {
      await undoScheduleAction.mutateAsync(operationId);
      setUndoableOperationId((current) => current === operationId ? null : current);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "撤销失败");
    }
  }

  const [updateRequest, setUpdateRequest] = useState(0);
  const updates = useAppUpdates(() => void openSettings(true));

  async function openSettings(showUpdates = false) {
    try {
      await draftFlusherRef.current?.();
      setUpdateRequest(previous => showUpdates ? previous + 1 : 0);
      setView("settings");
    } catch (error) {
      toast.error("任务草稿保存失败，暂未打开设置", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const openSettingsRef = useRef(openSettings);
  openSettingsRef.current = openSettings;
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("timeweave-navigation");
    channel.onmessage = (event) => {
      if (event.data === "open-settings") void openSettingsRef.current();
    };
    return () => channel.close();
  }, []);

  function shiftTimeline(direction: -1 | 1) {
    setSelectedDate((current) => shiftPeriod(current, listView ? "day" : gridMode, direction));
  }
  const {
    autoTask,
    agentPreview,
    agentCreateTask,
    agentEditBlock,
    agentPanelOpen,
    agentResetKey,
    initial: scheduleInitial,
    openAgentPreview,
    setAgentPanelOpen,
    handleScheduleDialogOpenChange,
    handleScheduleConfirmed,
  } = useSchedulePreviewCoordinator();

  useGlobalShortcuts(view === "timeline" ? "timeline" : "other", {
    "new-task": () => {
      if (view !== "timeline") return;
      setSidebarOpen(true);
      setInboxFocusRequest((request) => request + 1);
    },
    search: () => setSearchOpen(true),
    "agent-panel": () => { if (view !== "settings") setAgentPanelOpen((open) => !open); },
    "toggle-settings": () => {
      if (view === "settings") document.querySelector<HTMLButtonElement>("[data-settings-back]")?.click();
      else void openSettings();
    },
    undo: () => void undoLastScheduleAction(),
    "shortcut-help": () => onToggleShortcutHelp(),
    today: () => setSelectedDate(todayStr()),
    "previous-period": () => shiftTimeline(-1),
    "next-period": () => shiftTimeline(1),
    "view-day": () => { setGridMode("day"); setListView(false); setQuadrantView(false); },
    "view-3day": () => { setGridMode("3day"); setListView(false); setQuadrantView(false); },
    "view-week": () => { setGridMode("week"); setListView(false); setQuadrantView(false); },
    "view-month": () => { setGridMode("month"); setListView(false); setQuadrantView(false); },
  } satisfies Partial<Record<ShortcutId, () => void>>);

  // Every view shows the same Agent launcher and schedule dialog. Keeping
  // their props in one place means the four views cannot drift apart.
  const agentOverlayProps = {
    tasks: tasksQuery.data ?? [],
    agentPanelOpen,
    onAgentPanelOpenChange: setAgentPanelOpen,
    agentResetKey,
    onAgentPreview: openAgentPreview,
    scheduleTask: autoTask,
    onScheduleDialogOpenChange: handleScheduleDialogOpenChange,
    scheduleInitial,
    agentPreview,
    agentCreateTask,
    agentEditBlock,
    onScheduleConfirmed: handleScheduleConfirmed,
    onUndoableOperation: setUndoableOperationId,
  };

  useEffect(() => {
    if (blocksQuery.isLoading || blocksQuery.isError) return;
    const frame = requestAnimationFrame(() => {
      animateTimelineChanges.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [blocksQuery.isLoading, blocksQuery.isError]);

  const {
    pendingDrop,
    draggedTask,
    dragAnnouncement,
    handleDragStart,
    handleDragMove,
    handleDragOver,
    handleDragEnd,
    handleDragCancel,
  } = useWorkspaceDragDrop({
    dates,
    tasks: tasksQuery.data ?? [],
    pointerRef: dragPointerRef,
    createTimeBlock: async (input) => {
      const result = await scheduleAction.mutateAsync({ type: "create", ...input, kind: "focus" });
      setUndoableOperationId(result.id);
      return result;
    },
    moveTimeBlock: async ({ id, newStart, newEnd }) => {
      const result = await scheduleAction.mutateAsync({
        type: "move",
        blockId: id,
        newStart,
        newEnd,
      });
      setUndoableOperationId(result.id);
      return result;
    },
    reorderInboxTasks: reorderInboxTasks.mutateAsync,
    updateTaskPriority: async ({ taskId, priority }) => {
      const result = await updateTask.mutateAsync({ id: taskId, input: { priority } });
      return result;
    },
  });

  if (view === "review") {
    return (
      <AppViewShell
        {...agentOverlayProps}
        showAgent={false}
      >
        <div className="flex min-h-0 flex-1">
          <Suspense fallback={<ViewLoading />}>
            <ErrorBoundary label="每日复盘">
              <DailyReview
                onDateChange={setSelectedDate}
                date={selectedDate}
                    onBack={() => setView("timeline")}
              />
            </ErrorBoundary>
          </Suspense>
        </div>
      </AppViewShell>
    );
  }

  if (view === "settings") {
    return (
      <AppViewShell
        {...agentOverlayProps}
        showAgent={false}
      >
        <div data-agent-panel-room className="flex min-h-0 flex-1">
          <Suspense fallback={<ViewLoading />}>
            <Settings
              updates={updates}
              updateRequest={updateRequest}
              onBack={() => setView("timeline")}
              onPrepareForRestore={async () => {
                await draftFlusherRef.current?.();
                closeTaskDetail();
              }}
            />
          </Suspense>
        </div>
      </AppViewShell>
    );
  }

  return (
    <TooltipProvider delayDuration={450}>
      <DndContext
        sensors={sensors}
        accessibility={{
          announcements: {
            onDragStart: ({ active }) => `已开始拖动${active.data.current?.taskTitle ? `「${active.data.current.taskTitle}」` : "任务"}。`,
            onDragOver: () => undefined,
            onDragEnd: () => undefined,
            onDragCancel: () => "已取消拖动。",
          },
        }}
        collisionDetection={(args) => {
          const hits = pointerWithin(args);
          return hits.length ? hits : rectIntersection(args);
        }}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div className="flex h-screen flex-col overflow-hidden bg-bg">
          <div role="status" aria-live="polite" aria-atomic="true" data-workspace-drag-announcement className="sr-only">
            {dragAnnouncement}
          </div>
          <AppTopBar
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((open) => !open)}
            onNewSchedule={() => { setGridMode("day"); setListView(false); setQuadrantView(false); setNewScheduleRequested(true); }}
            onOpenReview={() => void (async () => { try { await draftFlusherRef.current?.(); setView("review"); } catch {} })()}
            mode={gridMode}
            onModeChange={(mode) => { setGridMode(mode); setListView(false); setQuadrantView(false); }}
            onOpenSettings={() => void openSettings()}
            onOpenSearch={() => setSearchOpen(true)}
            canUndoScheduleAction={undoableOperationId !== null}
            undoScheduleActionPending={undoScheduleAction.isPending}
            onUndoScheduleAction={() => void undoLastScheduleAction()}
            filter={scheduleFilter}
            onFilterChange={setScheduleFilter}
            sort={scheduleSort}
            onSortChange={setScheduleSort}
            tags={availableTags}
            listView={listView}
            onListViewChange={(active) => { setListView(active); if (active) setQuadrantView(false); }}
            quadrantView={quadrantView}
            onQuadrantViewChange={(active) => { setQuadrantView(active); if (active) setListView(false); }}
          />
            <div data-agent-panel-room className={`flex min-h-0 flex-1 ${agentPanelOpen ? "agent-panel-room" : ""}`}>
            <Inbox
              open={sidebarOpen}
              selectedId={selectedTaskId}
              onSelect={openTaskDetail}
              focusRequest={inboxFocusRequest}
              plannedTaskIds={plannedIds}
              onTogglePlanned={togglePlanned}
              onUndoableOperation={setUndoableOperationId}
              plannedPanel={<PlannedTasksPanel
                drawer
                date={selectedDate}
                tasks={(tasksQuery.data ?? []).filter((task) => plannedIds.has(task.id))}
                inboxCandidates={(tasksQuery.data ?? []).filter((task) => task.unscheduled && task.status === "pending" && !plannedIds.has(task.id))}
                adding={setPlanned.isPending}
                onAdd={(id) => togglePlanned(id, true)}
                loading={plannedQuery.isLoading || tasksQuery.isLoading}
                error={plannedQuery.isError || tasksQuery.isError}
                onRetry={() => { void plannedQuery.refetch(); void tasksQuery.refetch(); }}
                onRemove={(id) => togglePlanned(id, false)}
                onSchedule={(id, time) => void schedulePlanned(id, time)}
              />}
              onDeleted={(id) => {
                clearTaskDetail(id);
              }}
            />
            <div data-workspace-main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
              <WorkspaceHeading date={selectedDate} mode={gridMode} listView={listView} quadrantView={quadrantView} onDateChange={setSelectedDate} busyDates={busyDates} />
            {(listView || quadrantView || (scheduleFilter.tag !== null && gridMode !== "month")) && tasksQuery.isLoading ? (
              <div role="status" aria-live="polite" className="flex flex-1 items-center justify-center bg-bg text-sm text-ink-muted">正在加载任务…</div>
            ) : (listView || quadrantView || (scheduleFilter.tag !== null && gridMode !== "month")) && tasksQuery.isError ? (
              <div className="flex flex-1 items-center justify-center bg-bg">
                <QueryErrorState message={quadrantView ? "任务暂时无法加载，无法显示四象限。" : "任务暂时无法加载，无法显示标签和任务状态。"} isRetrying={tasksQuery.isFetching} onRetry={() => tasksQuery.refetch()} />
              </div>
            ) : quadrantView ? (
              <ErrorBoundary label="四象限">
                <QuadrantView tasks={tasksQuery.data ?? []} onSelectTask={(id) => openTaskDetail(id)} />
              </ErrorBoundary>
            ) : listView && !blocksQuery.isLoading && !blocksQuery.isError ? (
              <ScheduleListView
                date={selectedDate}
                blocks={selectScheduleBlocks((blocks ?? []).filter((block) => block.startAt.slice(0, 10) === selectedDate), tasksQuery.data ?? [], scheduleFilter, scheduleSort, filterNow)}
                tasks={tasksQuery.data ?? []}
                filtered={filterActive}
                hasUnfilteredBlocks={(blocks ?? []).some((block) => block.startAt.slice(0, 10) === selectedDate)}
                onSelectTask={openTaskDetail}
                onUndoableOperation={setUndoableOperationId}
                onOpenReview={() => setView("review")}
              />
            ) : gridMode === "month" && !listView ? (
              <MonthView
                date={selectedDate}
                onDateChange={setSelectedDate}
                onSelectDay={(day) => {
                  setSelectedDate(day);
                  setGridMode("day");
                }}
              />
            ) : blocksQuery.isLoading ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-1 items-center justify-center bg-bg text-sm text-ink-muted"
              >
                正在加载日程…
              </div>
            ) : blocksQuery.isError ? (
              <div className="flex flex-1 items-center justify-center bg-bg">
                <QueryErrorState
                  message="日程暂时无法加载。"
                  isRetrying={blocksQuery.isFetching}
                  onRetry={() => blocksQuery.refetch()}
                />
              </div>
            ) : (
              <ErrorBoundary label="时间轴">
                <Timeline
                  createRequested={newScheduleRequested}
                  onCreateHandled={() => setNewScheduleRequested(false)}
                  dates={dates}
                  blocks={blocks}
                  visibleBlockIds={visibleBlockIds}
                  filterActive={filterActive}
                  animateChanges={animateTimelineChanges.current}
                  selectedBlockId={selectedBlockId}
                  searchTargetId={searchTargetId}
                  onSearchLocated={() => setSearchTargetId(null)}
                  pendingDrop={pendingDrop}
                  onSelectBlock={setSelectedBlockId}
                  onSelectTask={(id, trigger, blockId) => {
                    void openTaskDetail(id, trigger, blockId, () => setSelectedBlockId(null));
                    setView("timeline");
                  }}
                  onNavigateDate={setSelectedDate}
                  onUndoableOperation={setUndoableOperationId}
                />
              </ErrorBoundary>
            )}
            <ScheduleSearch open={searchOpen} onOpenChange={setSearchOpen} onSelect={selectSearchResult} onSelectTask={async (id) => {
              const task = await api.getTask(id);
              if (!task) throw new Error("找不到任务");
              if (!await openTaskDetail(id)) throw new Error("任务详情未切换");
              queryClient.setQueryData(qk.task(id), task);
              setSelectedBlockId(null);
            }} />
            </div>
            {selectedTaskId && (!detailTask || detailTask.id !== selectedTaskId) && <aside aria-label="任务详情" style={{ width: inspectorWidth }} className="flex shrink-0 flex-col border-l border-line bg-surface p-4"><button type="button" aria-label="关闭任务详情" className="mb-4 self-end rounded px-2 py-1 text-sm text-ink-muted hover:bg-bg" onClick={() => { closeTaskDetail(); setSelectedBlockId(null); }}>关闭</button>{inspectorQuery.isError ? <QueryErrorState message="任务详情暂时无法加载。" isRetrying={inspectorQuery.isFetching} onRetry={()=>inspectorQuery.refetch()} /> : <div role="status" className="text-sm text-ink-muted">正在加载任务详情…</div>}</aside>}
            {detailTask && selectedTaskId === detailTask.id && (
              <Suspense fallback={null}>
                <ErrorBoundary label="任务详情">
                  <TaskDetail
                    onUndoableOperation={setUndoableOperationId}
                    key={detailTask.id}
                    task={detailTask}
                    blockId={detailBlockId}
                    selectedDate={selectedDate}
                    open={selectedTaskId === detailTask.id}
                    onClose={() => { closeTaskDetail(); setSelectedBlockId(null); }}
                    onRegisterDraftFlusher={(flusher) => {
                      draftFlusherRef.current = flusher;
                    }}
                    inspectorWidth={inspectorWidth}
                    onInspectorWidthChange={handleInspectorWidthChange}
                  />
                </ErrorBoundary>
              </Suspense>
            )}
          </div>
          <AgentOverlays
            {...agentOverlayProps}
          />
        </div>
        <DragOverlay style={{ pointerEvents: "none" }}>
          {draggedTask ? (
            <div className="rounded-lg border border-accent bg-surface px-3 py-2 text-sm text-ink shadow-xl">
              {draggedTask.title}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </TooltipProvider>
  );
}

function ViewLoading() {
  return (
    <div className="flex flex-1 items-center justify-center bg-bg text-sm text-ink-faint">
      加载中…
    </div>
  );
}

export default function App() {
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const { resolved: resolvedTheme } = useThemePreference();

  return (
    <QueryClientProvider client={queryClient}>
      <CrossWindowRefresh />
      <ErrorBoundary label="应用">
        <AppShell
          onToggleShortcutHelp={() =>
            setShortcutHelpOpen((open) => !open)
          }
        />
        <ShortcutHelp
          open={shortcutHelpOpen}
          onOpenChange={setShortcutHelpOpen}
        />
      </ErrorBoundary>
      <Toaster
        position="bottom-center"
        closeButton
        theme={resolvedTheme}
        toastOptions={{
          classNames: {
            toast: "!rounded-xl !border-line !bg-surface !text-ink !shadow-xl",
            description: "!text-ink-muted",
          },
        }}
      />
    </QueryClientProvider>
  );
}
