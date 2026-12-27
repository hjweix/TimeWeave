import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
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
import { CommandPalette } from "./components/CommandPalette";
import type { TimeBlock } from "./types";
import { api } from "./api";
import { Inbox } from "./components/Inbox";
import { Timeline } from "./components/Timeline";
import { TimeLandscape } from "./components/TimeLandscape";
import { TrialDialog } from "./components/TrialDialog";
import { InlineTrial } from "./components/InlineTrial";
import { ReplanToday } from "./components/ReplanToday";
import { MonthView } from "./components/MonthView";
import { QuadrantView } from "./components/QuadrantView";
import { SchedulePreviewProvider } from "./components/SchedulePreview";
import { AgentOverlays, AppViewShell } from "./components/AppViewShell";
import { AgentPanelHost } from "./components/AgentLauncher";
import {
  useUserScheduleAction,
  useUndoUserScheduleAction,
  useOperationHistory,
  useUndoAgentSchedule,
  useReorderInboxTasks,
  useTasks,
  useTimeBlocksForDates,
  useAllTimeBlocks,
  usePlannedTasks,
  useSetPlannedTask,
  useUpdateTask,
  qk,
} from "./hooks/useData";
import { addDays, dateOfDateTime, dateTimeFromMinutes, mondayOf, todayStr } from "./lib/time";
import { firstFit, freeWindows } from "./lib/trialSlots";
import { landscapeSegments } from "./lib/timeLandscape";
import { selectCarryover } from "./lib/carryover";
import { PX_PER_MINUTE, SPACIOUS_PX_PER_MINUTE } from "./lib/timeline";
import { PlannedTasksPanel } from "./components/PlannedTasksPanel";
import { shiftPeriod } from "./lib/time";
import { reportMutationError } from "./lib/mutationError";
import { rememberRecentTask } from "./lib/searchHistory";
import { readWorkspacePreferences, writeWorkspacePreferences, type WorkspacePreferences } from "./lib/workspacePreferences";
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
import { ViewStatus } from "./components/ui/ViewStatus";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { useWorkspaceDragDrop } from "./hooks/useWorkspaceDragDrop";
import { useTaskInspector } from "./hooks/useTaskInspector";
import { useAppUpdates } from "./hooks/useAppUpdates";
import { useSchedulePreviewCoordinator } from "./hooks/useSchedulePreviewCoordinator";
import { clampInspectorWidth, DEFAULT_INSPECTOR_WIDTH } from "./components/InspectorResizeHandle";
import { useThemePreference } from "./lib/theme";
import { useMediaQuery } from "./hooks/useMediaQuery";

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

// These reads go to the local database. Keep schedule previews and undo
// history current even while the webview reports no network connection.
for (const key of [qk.tasks, qk.plannedTasks, ["blocks"], ["summary"], qk.operationHistory, qk.agentOperations]) {
  queryClient.setQueryDefaults(key, { networkMode: "always" });
}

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
  const [workspacePreferences, setWorkspacePreferences] = useState(readWorkspacePreferences);
  const [gridMode, setGridMode] = useState<GridMode>(workspacePreferences.defaultView);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [searchTargetId, setSearchTargetId] = useState<string | null>(null);
  const [undoableOperationId, setUndoId] = useState<string | null>(null);
  // Toast callbacks can outlive the render and the action that created them.
  const latestUndo = useRef<string | null>(null);
  const undoBusy = useRef(false);
  const undoNotice = useRef<string | number | null>(null);
  const setUndoableOperationId = useCallback((id: string | null) => {
    if (undoNotice.current !== null) toast.dismiss(undoNotice.current);
    undoNotice.current = null;
    latestUndo.current = id;
    setUndoId(id);
  }, []);
  const [sidebarOpen, setSidebarOpen] = useState(workspacePreferences.sidebarOpen);
  const [newScheduleRequested, setNewScheduleRequested] = useState(false);
  const [inboxFocusRequest, setInboxFocusRequest] = useState(0);
  const [scheduleFilter, setScheduleFilter] = useState<ScheduleFilter>(DEFAULT_SCHEDULE_FILTER);
  const [scheduleSort, setScheduleSort] = useState<ScheduleSort>("time");
  const [listView, setListView] = useState(false);
  const [quadrantView, setQuadrantView] = useState(false);
  const [timelineScale, setTimelineScale] = useState<"compact" | "spacious">(() => {
    try { return localStorage.getItem("timeweave.timelineScale") === "compact" ? "compact" : "spacious"; }
    catch { return "spacious"; }
  });
  const pixelsPerMinute = gridMode === "day" && timelineScale === "spacious" ? SPACIOUS_PX_PER_MINUTE : PX_PER_MINUTE;
  function changeTimelineScale(scale: "compact" | "spacious") {
    setTimelineScale(scale);
    try { localStorage.setItem("timeweave.timelineScale", scale); } catch { /* Session only. */ }
  }
  const [returnToNowRequest, setReturnToNowRequest] = useState(0);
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
  const workspaceRef = useRef<HTMLDivElement>(null);
  function locateFragment(id: string) {
    const card = workspaceRef.current?.querySelector<HTMLElement>(`[data-block-card="${CSS.escape(id)}"]`);
    if (!card) return;
    card.scrollIntoView({ block: "center", inline: "nearest" });
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const highlight = "2px solid var(--color-accent)";
    card.animate({ outline: [highlight, reduced ? highlight : "2px solid transparent"] }, { duration: 900 });
  }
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
  const undoReplan = useUndoAgentSchedule();
  // Observe the history panel's cache without fetching history at startup.
  const history = useOperationHistory(false);
  useEffect(() => {
    if (!undoableOperationId || undoBusy.current || latestUndo.current !== undoableOperationId) return;
    const operation = history.data?.find(entry => entry.id === undoableOperationId);
    if (operation && !operation.reversible) setUndoableOperationId(null);
  }, [history.data, undoableOperationId, setUndoableOperationId]);
  const replanId = useRef<string | null>(null);
  const [replanning, setReplanning] = useState(false);
  const reorderInboxTasks = useReorderInboxTasks();
  const updateTask = useUpdateTask();
  const tasksQuery = useTasks();
  const plannedQuery = usePlannedTasks(selectedDate);
  const setPlanned = useSetPlannedTask();
  const plannedIds = new Set(plannedQuery.data ?? []);
  function refreshToday() {
    setFilterNow(new Date());
    void queryClient.invalidateQueries({ queryKey: qk.blocks(selectedDate) });
    void tasksQuery.refetch();
    void plannedQuery.refetch();
  }
  const [trial, setTrial] = useState<"inbox" | "planned" | null>(null);
  const [inlineTaskId, setInlineTaskId] = useState<string | null>(null);
  const [inlineDuration, setInlineDuration] = useState(30);
  const [inlineError, setInlineError] = useState("");
  const inlineSaving = useRef(false);
  const inlineTrigger = useRef<HTMLElement | null>(null);
  const [quietDay, setQuietDay] = useState(() => {
    try { return localStorage.getItem("timeweave.quietDay"); } catch { return null; }
  });
  function quietToday() {
    setQuietDay(selectedDate);
    try { localStorage.setItem("timeweave.quietDay", selectedDate); } catch { /* Session only. */ }
  }
  const trialDay = view === "timeline" && !listView && !quadrantView && gridMode === "day" && selectedDate === todayStr();
  const canTry = trialDay && tasksQuery.isSuccess && plannedQuery.isSuccess && !blocksQuery.isLoading && !blocksQuery.isError;
  useEffect(() => {
    if (!trialDay) { setTrial(null); setInlineTaskId(null); setReplanning(false); }
  }, [trialDay]);
  function openTrial(source: "inbox" | "planned") {
    setFilterNow(new Date());
    setInlineTaskId(null);
    setTrial(source);
  }
  function openInlineTrial(taskId: string) {
    if (!canTry || inlineSaving.current) return;
    inlineTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFilterNow(new Date());
    setInlineDuration(30);
    setInlineError("");
    setTrial(null);
    setReplanning(false);
    setInlineTaskId(taskId);
  }
  function closeInlineTrial() {
    if (inlineSaving.current) return;
    setInlineTaskId(null);
    setInlineError("");
    requestAnimationFrame(() => { if (inlineTrigger.current?.isConnected) inlineTrigger.current.focus({ preventScroll: true }); });
  }
  const inlineTask = (tasksQuery.data ?? []).find(t => t.id === inlineTaskId && t.unscheduled && t.status === "pending");
  const inlineNowMinutes = filterNow.getHours() * 60 + filterNow.getMinutes();
  const inlineSlot = inlineTask && trialDay && blocks
    ? firstFit(freeWindows(inlineNowMinutes, landscapeSegments(selectedDate, blocks)), inlineDuration)
    : undefined;
  async function confirmInlineTrial() {
    if (!inlineTask || !inlineSlot || inlineSaving.current || scheduleAction.isPending) return;
    const clock = new Date();
    if (todayStr() !== selectedDate || clock.getHours() * 60 + clock.getMinutes() > inlineSlot.start) {
      refreshToday(); setInlineError("时间已变化，请重新核对预览。"); return;
    }
    inlineSaving.current = true;
    try {
      const result = await scheduleAction.mutateAsync({ type: "create_planned", taskId: inlineTask.id, kind: "focus", requireFree: true,
        startAt: dateTimeFromMinutes(selectedDate, inlineSlot.start), endAt: dateTimeFromMinutes(selectedDate, inlineSlot.end) });
      setInlineTaskId(null); setInlineError("");
      announceSchedule(result.id, "已安排到今天");
    } catch (error) {
      refreshToday(); setInlineError(error instanceof Error ? error.message : "安排失败，请重新核对时间。");
    } finally { inlineSaving.current = false; }
  }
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
  const inlineNext = inlineSlot && blocks && landscapeSegments(selectedDate, blocks).find(part => part.start === inlineSlot.end + inlineSlot.remaining);
  const availableTags = [...new Set((tasksQuery.data ?? []).flatMap((task) => task.tags))].sort();

  // The date picker marks the days that already carry scheduled work, so the
  // user can tell a busy day from a free one before jumping to it.
  const allBlocksQuery = useAllTimeBlocks();
  const sidebarCarryover = useMemo(() => selectCarryover(allBlocksQuery.data ?? [], todayStr()), [allBlocksQuery.data, filterNow]);
  function openCarryover(block: TimeBlock, trigger: HTMLElement) {
    changeCalendarView("day");
    const date = dateOfDateTime(block.startAt);
    setSelectedDate(date);
    setScheduleFilter(DEFAULT_SCHEDULE_FILTER);
    setSelectedBlockId(block.id);
    setSearchTargetId(block.id);
    void selectTaskForDetail(block.taskId, trigger, block.id);
  }
  async function completeCarryover(block: TimeBlock) {
    try {
      const result = await scheduleAction.mutateAsync({ type: "complete", blockId: block.id, status: "completed" });
      setUndoableOperationId(result.id);
    } catch (error) { reportMutationError(error, "完成遗留事项失败"); }
  }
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

  function announceSchedule(id: string, message: string) {
    setUndoableOperationId(id);
    undoNotice.current = toast.success(message, {
      duration: 5500,
      action: { label: "撤销", onClick: () => void undoLastScheduleAction(id) },
    });
  }

  async function undoLastScheduleAction(operationId = latestUndo.current) {
    if (!operationId || operationId !== latestUndo.current || undoBusy.current) return;
    undoBusy.current = true;
    try {
      if (operationId === replanId.current) await undoReplan.mutateAsync(operationId);
      else await undoScheduleAction.mutateAsync(operationId);
      if (latestUndo.current === operationId) {
        setUndoableOperationId(null);
        toast.success("已撤销上次操作", { duration: 2200 });
      }
    } catch (error) {
      reportMutationError(error, "撤销失败");
    } finally {
      undoBusy.current = false;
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

  // Wide windows give the task detail and the Agent one shared right rail,
  // so the calendar keeps the full width of the workspace. Narrow windows
  // keep the Agent as a drawer above the workspace.
  const wideViewport = useMediaQuery("(min-width: 1001px)");
  const wideLayout = wideViewport && workspacePreferences.agentLayout === "rail";
  const [railTab, setRailTab] = useState<"detail" | "agent">("detail");
  const agentPaneVisible = wideLayout ? railTab === "agent" : agentPanelOpen;

  // The Agent is mounted as soon as it has been opened once. Switching the
  // rail tab keeps it alive, so the conversation and the unsent draft
  // survive a trip to the task detail.
  useEffect(() => {
    if (!agentPanelOpen && wideLayout) setRailTab("detail");
  }, [agentPanelOpen, wideLayout]);

  function handleAgentOpenChange(open: boolean) {
    if (wideLayout) {
      setAgentPanelOpen(open);
      setRailTab(open ? "agent" : "detail");
      return;
    }
    setAgentPanelOpen(open);
  }

  // Opening a task is an explicit request to look at that task, so the rail
  // shows the detail even when the Agent was the pane in front.
  function selectTaskForDetail(...args: Parameters<typeof openTaskDetail>) {
    const result = openTaskDetail(...args);
    if (wideLayout) setRailTab("detail");
    const [taskId] = args;
    if (taskId && taskId !== selectedTaskId) {
      const task = tasksQuery.data?.find((item) => item.id === taskId);
      if (task) void result.then((opened) => {
        if (opened) rememberRecentTask({ id: task.id, title: task.title });
      });
    }
    return result;
  }

  function changeCalendarView(mode: GridMode) {
    setGridMode(mode);
    setListView(false);
    setQuadrantView(false);
  }

  function changeWorkspacePreferences(next: WorkspacePreferences) {
    try {
      writeWorkspacePreferences(next);
      if (next.defaultView !== workspacePreferences.defaultView) changeCalendarView(next.defaultView);
      if (next.sidebarOpen !== workspacePreferences.sidebarOpen) setSidebarOpen(next.sidebarOpen);
      if (next.agentLayout !== workspacePreferences.agentLayout) handleAgentOpenChange(false);
      setWorkspacePreferences(next);
    } catch {
      toast.error("工作区偏好保存失败，请重试");
    }
  }

  function requestNewSchedule() {
    changeCalendarView("day");
    setNewScheduleRequested(true);
  }

  useGlobalShortcuts(view === "timeline" ? "timeline" : "other", {
    "new-task": () => {
      if (view !== "timeline") return;
      setSidebarOpen(true);
      setInboxFocusRequest((request) => request + 1);
    },
    search: () => setSearchOpen(true),
    "command-palette": () => setCommandsOpen(true),
    "agent-panel": () => {
      if (view === "settings") return;
      if (wideLayout) {
        handleAgentOpenChange(railTab !== "agent");
        return;
      }
      setAgentPanelOpen((open) => !open);
    },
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
    agentPanelOpen: agentPaneVisible,
    agentSurface: wideLayout ? ("rail" as const) : ("overlay" as const),
    agentPanelHidden: false,
    agentContext: { date: selectedDate, task: detailTask?.id === selectedTaskId ? detailTask : undefined },
    onAgentPanelOpenChange: handleAgentOpenChange,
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

  // The right rail shows one pane at a time. It exists while a task is
  // selected or while the Agent is the pane in front, so the workspace gets
  // the full width whenever there is nothing to show.
  const railVisible = Boolean(selectedTaskId) || railTab === "agent";

  const detailPane = (
    <>
      {selectedTaskId && (!detailTask || detailTask.id !== selectedTaskId) && (
        <aside
          aria-label="任务详情"
          style={wideLayout ? undefined : { width: inspectorWidth }}
          className={`flex shrink-0 flex-col border-l border-line bg-surface p-4 ${wideLayout ? "min-h-0 flex-1" : ""}`}
        >
          <button
            type="button"
            aria-label="关闭任务详情"
            className="mb-4 self-end rounded px-2 py-1 text-sm text-ink-muted hover:bg-bg"
            onClick={() => { closeTaskDetail(); setSelectedBlockId(null); }}
          >
            关闭
          </button>
          {inspectorQuery.isError
            ? <QueryErrorState message="任务详情暂时无法加载。" isRetrying={inspectorQuery.isFetching} onRetry={() => inspectorQuery.refetch()} />
            : <div role="status" className="text-sm text-ink-muted">正在加载任务详情…</div>}
        </aside>
      )}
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
              embedded={wideLayout}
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
    </>
  );

  // The rail tabs follow the manual activation pattern: the arrow keys move
  // the focus, Enter or Space opens the focused pane.
  function handleRailTabKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'),
    );
    if (tabs.length === 0) return;
    const current = tabs.findIndex((tab) => tab === document.activeElement);
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(current + step + tabs.length) % tabs.length] ?? tabs[0];
    next.focus();
  }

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
    pixelsPerMinute,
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
              workspacePreferences={workspacePreferences}
              onWorkspacePreferencesChange={changeWorkspacePreferences}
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
      <SchedulePreviewProvider>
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
        <div className="flex h-screen flex-col overflow-hidden bg-bg"
          style={{ "--agent-inspector-offset": wideViewport && !wideLayout && selectedTaskId ? `${inspectorWidth}px` : "0px" } as React.CSSProperties}>
          <div role="status" aria-live="polite" aria-atomic="true" data-workspace-drag-announcement className="sr-only">
            {dragAnnouncement}
          </div>
          <AppTopBar
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((open) => !open)}
            onReturnToNow={() => setReturnToNowRequest(n => n + 1)}
            timelineScale={timelineScale}
            onTimelineScaleChange={changeTimelineScale}
            onNewSchedule={requestNewSchedule}
            onOpenReview={() => void (async () => { try { await draftFlusherRef.current?.(); setView("review"); } catch {} })()}
            mode={gridMode}
            onModeChange={changeCalendarView}
            onOpenSettings={() => void openSettings()}
            onOpenSearch={() => setSearchOpen(true)}
            canUndoScheduleAction={undoableOperationId !== null}
            undoScheduleActionPending={undoScheduleAction.isPending || undoReplan.isPending}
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
            <div data-agent-panel-room className="flex min-h-0 flex-1">
            <Inbox
              onTrial={canTry ? openTrial : undefined}
              onTrialTask={canTry ? openInlineTrial : undefined}
              carryover={sidebarCarryover}
              onCarryoverSelect={openCarryover}
              onCarryoverComplete={block => void completeCarryover(block)}
              open={sidebarOpen}
              selectedId={inlineTaskId ?? selectedTaskId}
              onSelect={selectTaskForDetail}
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
                onTrialTask={canTry ? openInlineTrial : undefined}
                onSelectTask={id => void selectTaskForDetail(id)}
              />}
              onDeleted={(id) => {
                clearTaskDetail(id);
              }}
            />
            <div ref={workspaceRef} data-workspace-main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
              {trialDay && replanning && <ReplanToday date={selectedDate} blocks={blocks} visible={visibleBlockIds}
                onClose={() => setReplanning(false)} refresh={refreshToday}
                onSaved={id => { replanId.current = id; setReplanning(false); announceSchedule(id, "已更新今日安排"); }} />}
              {canTry && trial && <TrialDialog date={selectedDate} now={filterNow} blocks={blocks}
                tasks={tasksQuery.data.filter(t => t.unscheduled && t.status === "pending" && (trial === "inbox" || plannedIds.has(t.id)))}
                refresh={refreshToday}
                onClose={() => setTrial(null)}
                onSaved={id => { setTrial(null); announceSchedule(id, "已安排到今天"); }} />}
              <WorkspaceHeading date={selectedDate} mode={gridMode} listView={listView} quadrantView={quadrantView} onDateChange={setSelectedDate} busyDates={busyDates}>
                {gridMode === "day" && !listView && !quadrantView && !blocksQuery.isLoading && !blocksQuery.isError &&
                  (scheduleFilter.tag === null || tasksQuery.isSuccess) && (
                    <TimeLandscape date={selectedDate} blocks={filteredBlocks} now={filterNow}
                      filtered={filterActive} onLocate={locateFragment} />
                  )}
              </WorkspaceHeading>
            {(listView || quadrantView || (scheduleFilter.tag !== null && gridMode !== "month")) && tasksQuery.isLoading ? (
              <div role="status" aria-live="polite" className="flex flex-1 items-center justify-center bg-bg text-sm text-ink-muted">正在加载任务…</div>
            ) : (listView || quadrantView || (scheduleFilter.tag !== null && gridMode !== "month")) && tasksQuery.isError ? (
              <div className="flex flex-1 items-center justify-center bg-bg">
                <QueryErrorState message={quadrantView ? "任务暂时无法加载，无法显示四象限。" : "任务暂时无法加载，无法显示标签和任务状态。"} isRetrying={tasksQuery.isFetching} onRetry={() => tasksQuery.refetch()} />
              </div>
            ) : quadrantView ? (
              <ErrorBoundary label="四象限">
                <QuadrantView tasks={tasksQuery.data ?? []} onSelectTask={(id) => selectTaskForDetail(id)} />
              </ErrorBoundary>
            ) : listView && !blocksQuery.isLoading && !blocksQuery.isError ? (
              <ScheduleListView
                date={selectedDate}
                blocks={selectScheduleBlocks((blocks ?? []).filter((block) => block.startAt.slice(0, 10) === selectedDate), tasksQuery.data ?? [], scheduleFilter, scheduleSort, filterNow)}
                tasks={tasksQuery.data ?? []}
                filtered={filterActive}
                hasUnfilteredBlocks={(blocks ?? []).some((block) => block.startAt.slice(0, 10) === selectedDate)}
                onSelectTask={selectTaskForDetail}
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
                  pixelsPerMinute={pixelsPerMinute}
                  returnToNowRequest={returnToNowRequest}
                  hideCarryover={sidebarOpen}
                  trialPreview={canTry && inlineTaskId ? <InlineTrial task={inlineTask} slot={inlineSlot}
                    duration={inlineDuration} pixelsPerMinute={pixelsPerMinute} nowMinutes={inlineNowMinutes}
                    nextTitle={inlineNext && visibleBlockIds.has(inlineNext.block.id) ? inlineNext.block.taskTitle : undefined}
                    busy={scheduleAction.isPending} error={inlineError}
                    onDuration={n => { setInlineDuration(n); setInlineError(""); }}
                    onConfirm={() => void confirmInlineTrial()} onCancel={closeInlineTrial} /> : undefined}
                  trialPreviewStart={canTry && inlineTaskId ? inlineSlot?.start ?? inlineNowMinutes : undefined}
                  onReplan={trialDay && filteredBlocks.length ? () => { setInlineTaskId(null); setReplanning(true); } : undefined}
                  onTrial={canTry && quietDay !== selectedDate ? () => openTrial("inbox") : undefined}
                  onQuiet={quietToday}
                  createRequested={newScheduleRequested}
                  onCreateHandled={() => setNewScheduleRequested(false)}
                  dates={dates}
                  blocks={blocks}
                  tasks={tasksQuery.data}
                  visibleBlockIds={visibleBlockIds}
                  filterActive={filterActive}
                  animateChanges={animateTimelineChanges.current}
                  selectedBlockId={selectedBlockId}
                  searchTargetId={searchTargetId}
                  onSearchLocated={() => setSearchTargetId(null)}
                  pendingDrop={pendingDrop}
                  onSelectBlock={setSelectedBlockId}
                  onSelectTask={(id, trigger, blockId) => {
                    void selectTaskForDetail(id, trigger, blockId, () => setSelectedBlockId(null));
                    setView("timeline");
                  }}
                  onNavigateDate={setSelectedDate}
                  onUndoableOperation={setUndoableOperationId}
                />
              </ErrorBoundary>
            )}
            {commandsOpen && <CommandPalette close={() => setCommandsOpen(false)} commands={[
              { label: "新建日程", run: requestNewSchedule },
              { label: "搜索任务或日程", run: () => setSearchOpen(true) },
              { label: "打开设置", run: () => void openSettings() },
              { label: "切换到日视图", run: () => changeCalendarView("day") },
              { label: "切换到 3 日视图", run: () => changeCalendarView("3day") },
              { label: "切换到周视图", run: () => changeCalendarView("week") },
              { label: "切换到月视图", run: () => changeCalendarView("month") },
            ]} />}
            <ScheduleSearch open={searchOpen} onOpenChange={setSearchOpen} onSelect={selectSearchResult} onSelectTask={async (id) => {
              const task = await api.getTask(id);
              if (!task) throw new Error("找不到任务");
              if (!await selectTaskForDetail(id)) throw new Error("任务详情未切换");
              queryClient.setQueryData(qk.task(id), task);
              setSelectedBlockId(null);
            }} />
            </div>
            {wideLayout ? (
              <aside
                data-right-rail
                style={railVisible ? { width: inspectorWidth } : { display: "none" }}
                className="flex shrink-0 flex-col bg-surface shadow-[inset_1px_0_0_var(--color-line)]"
              >
                  <div
                    role="tablist"
                    aria-label="右侧面板"
                    className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1"
                    onKeyDown={handleRailTabKeyDown}
                  >
                    <button
                      type="button"
                      role="tab"
                      id="right-rail-tab-detail"
                      data-right-rail-tab="detail"
                      aria-selected={railTab === "detail"}
                      aria-controls="right-rail-panel"
                      tabIndex={railTab === "detail" ? 0 : -1}
                      disabled={!selectedTaskId}
                      onClick={() => setRailTab("detail")}
                      className={`h-8 rounded-md px-3 text-xs font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring-accent-18)] disabled:cursor-not-allowed disabled:opacity-40 ${railTab === "detail" ? "bg-bg text-ink" : "text-ink-muted hover:bg-bg hover:text-ink"}`}
                    >
                      详情
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id="right-rail-tab-agent"
                      data-right-rail-tab="agent"
                      aria-selected={railTab === "agent"}
                      aria-controls="right-rail-panel"
                      tabIndex={railTab === "agent" ? 0 : -1}
                      onClick={() => { setAgentPanelOpen(true); setRailTab("agent"); }}
                      className={`h-8 rounded-md px-3 text-xs font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring-accent-18)] ${railTab === "agent" ? "bg-bg text-ink" : "text-ink-muted hover:bg-bg hover:text-ink"}`}
                    >
                      Agent
                    </button>
                  </div>
                  <div
                    id="right-rail-panel"
                    role="tabpanel"
                    aria-labelledby={railTab === "agent" ? "right-rail-tab-agent" : "right-rail-tab-detail"}
                    className="flex min-h-0 flex-1 flex-col"
                  >
                    {railTab === "detail" && detailPane}
                    <div
                      style={railTab === "agent" ? undefined : { display: "none" }}
                      className="flex min-h-0 flex-1 flex-col pb-20"
                    >
                      <AgentPanelHost
                        tasks={tasksQuery.data ?? []}
                        open={agentPanelOpen}
                        hidden={railTab !== "agent"}
                        surface="rail"
                        onOpenChange={handleAgentOpenChange}
                        resetKey={agentResetKey}
                        onPreview={openAgentPreview}
                        context={agentOverlayProps.agentContext}
                      />
                    </div>
                  </div>
                </aside>
            ) : (
              detailPane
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
      </SchedulePreviewProvider>
    </TooltipProvider>
  );
}

function ViewLoading() {
  return <ViewStatus loading className="flex-1 bg-bg">加载中…</ViewStatus>;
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
        containerAriaLabel="操作提示"
        closeButton
        theme={resolvedTheme}
        toastOptions={{
          closeButtonAriaLabel: "关闭提示",
          classNames: {
            toast: "tw-notice !rounded-xl !border-line !bg-surface !text-ink",
            title: "!font-medium",
            content: "min-w-0 [overflow-wrap:anywhere]",
            description: "!text-ink-muted [overflow-wrap:anywhere]",
            actionButton: "!h-8 !shrink-0 !rounded-lg !bg-break-block !px-3 !text-break-block-ink",
            closeButton: "!border-line !bg-surface !text-ink-muted",
          },
        }}
      />
    </QueryClientProvider>
  );
}
