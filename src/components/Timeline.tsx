import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import type {
  Task,
  TimeBlock,
  TimeBlockKind,
  TimeBlockStatus,
} from "../types";
import {
  assignLanes,
  heightForBlock,
  LAST_VALID_MINUTE,
  MINUTES_PER_DAY,
  PX_PER_MINUTE,
  selectionRangeFromMinutes,
  sortBlocksChronologically,
  SNAP_MINUTES,
  TIME_LABEL_WIDTH,
  topForTime,
} from "../lib/timeline";
import {
  dateTimeFromMinutes,
  dateOfDateTime,
  durationMinutes,
  formatClock,
  formatDateHeading,
  formatMinutes,
  minutesOfDateTime,
  timeOfMinutes,
  toDateStr,
} from "../lib/time";
import { DraftBlock, EditorPreview } from "./SchedulePreview";
import { ScheduleRange } from "./ScheduleRange";
import { formatOverdueDuration } from "../lib/dateTime";
import { selectCarryover } from "../lib/carryover";
import { dayLayoutBlock } from "../lib/timeLandscape";
import { freeWindows } from "../lib/trialSlots";
import { formatErrorMessage } from "../lib/errorMessage";
import { taskDescriptionPreview } from "../lib/taskDescriptionPreview";
import { findCopySlot } from "../lib/copySlot";
import { toast } from "sonner";
import {
  useMergeSplitGroup,
  useUserScheduleAction,
  useUpdateTimeBlock,
  useAppPreferences,
  useAllTimeBlocks,
  useCreateScheduledTask,
  useProjects,
} from "../hooks/useData";
import { BlockCard } from "./BlockCard";
import { overlayVariants } from "../lib/motion";
import { RepeatSettings, type Cadence } from "./RepeatSettings";
import {
  Button,
  Input,
  Select,
} from "./ui/FormControls";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/Popover";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { ProjectCombobox } from "./ui/ProjectCombobox";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Flag,
  Tags,
} from "lucide-react";
import {
  MotionCollapse,
  MotionError,
  MotionIconSwap,
  MotionItem,
  Presence,
} from "./ui/MotionPresence";
import { useTimelineBlockInteraction } from "../hooks/useTimelineBlockInteraction";
import { recordTimelineDiagnostic } from "../lib/timelineDiagnostics";
import { useTimelineGridSelection } from "../hooks/useTimelineGridSelection";

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MarkdownEditor = lazy(() =>
  import("./ui/MarkdownEditor").then((module) => ({
    default: module.MarkdownEditor,
  })),
);

interface QuickCreateState {
  date: string;
  minutes: number;
  title: string;
  markdownContent: string;
  showDetails: boolean;
  priority: number;
  tags: string;
  duration: number;
  kind: TimeBlockKind;
  repeatEnabled: boolean;
  repeatMode: "daily" | "weekly" | "monthly" | "yearly" | "workdays" | "custom";
  weekdays: number;
  repeatEndDate: string;
  repeatInterval: string;
  repeatCadence?: Cadence;
  repeatStartDate?: string;
  repeatMaxOccurrences: string;
  insertIntoBlockId: string | null;
  projectId: string | null;
  projectName?: string;
}

function weekdayBit(date: string): number {
  return 1 << ((new Date(`${date}T00:00:00`).getDay() + 6) % 7);
}

function weekdaysFor(
  mode: QuickCreateState["repeatMode"],
  custom: number,
): number {
  if (mode === "daily") return 0b111_1111;
  if (mode === "workdays") return 0b001_1111;
  return custom;
}

function SplitPreview({ block, range, pixelsPerMinute }: {
  block: TimeBlock;
  range: { startMinutes: number; endMinutes: number };
  pixelsPerMinute: number;
}) {
  const start = minutesOfDateTime(block.startAt);
  const end = minutesOfDateTime(block.endAt);
  const segments = [
    { label: "前段", start, end: range.startMinutes },
    { label: "插入", start: range.startMinutes, end: range.endMinutes },
    { label: "后段", start: range.endMinutes, end },
  ];
  if (segments[0].end - start < SNAP_MINUTES || end - segments[2].start < SNAP_MINUTES || range.endMinutes <= range.startMinutes) return null;
  return (
    <div data-split-preview className="pointer-events-none absolute inset-0 z-30">
      <div className="absolute inset-x-0 bottom-full flex flex-wrap gap-x-2 gap-y-0.5 rounded-md bg-surface px-2 py-1 text-[10px] font-medium tabular-nums text-ink shadow-md">
        {segments.map((segment) => (
          <span key={segment.label} className={segment.label === "插入" ? "text-accent-strong" : ""}>
            {segment.label} {timeOfMinutes(segment.start)}–{timeOfMinutes(segment.end)}
          </span>
        ))}
      </div>
      {segments.map((segment) => (
        <div
          key={segment.label}
          className={`absolute inset-x-1 rounded-sm border border-accent/60 ${segment.label === "插入" ? "border-dashed bg-accent/20" : "bg-surface/15"}`}
          style={{
            top: (segment.start - start) * pixelsPerMinute,
            height: (segment.end - segment.start) * pixelsPerMinute,
          }}
        />
      ))}
    </div>
  );
}

function centerCurrentTime(scroller: HTMLElement, now: Date, pixelsPerMinute: number) {
  const minutes = now.getHours() * 60 + now.getMinutes();
  // The browser clamps the scroll position near the start and end of the day.
  scroller.scrollTop = minutes * pixelsPerMinute - scroller.clientHeight / 2;
}

export function Timeline({
  pixelsPerMinute = PX_PER_MINUTE,
  returnToNowRequest, trialPreview, trialPreviewStart, hideCarryover = false,
  onTrial, onQuiet, onReplan,
  dates,
  blocks,
  tasks,
  visibleBlockIds,
  filterActive,
  animateChanges,
  selectedBlockId,
  searchTargetId,
  onSearchLocated,
  pendingDrop,
  onSelectBlock,
  onSelectTask,
  createRequested, onCreateHandled,
  onNavigateDate,
  onUndoableOperation,
}: {
  pixelsPerMinute?: number;
  returnToNowRequest?: number;
  trialPreview?: React.ReactNode;
  trialPreviewStart?: number;
  hideCarryover?: boolean;
  dates: string[];
  onTrial?: () => void;
  onQuiet: () => void;
  onReplan?: () => void;
  blocks: TimeBlock[];
  tasks?: Task[];
  visibleBlockIds: Set<string>;
  filterActive: boolean;
  animateChanges: boolean;
  selectedBlockId: string | null;
  searchTargetId: string | null;
  onSearchLocated: () => void;
  pendingDrop: {
    date: string;
    minutes: number;
    durationMinutes?: number;
  } | null;
  onSelectBlock: (id: string | null) => void;
  onSelectTask: (id: string, trigger?: HTMLElement, blockId?: string) => void;
  createRequested?: boolean;
  onCreateHandled?: () => void;
  onNavigateDate: (date: string) => void;
  onUndoableOperation: (operationId: string) => void;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const taskDetails = useMemo(() => new Map(tasks?.map((task) => [
    task.id,
    { description: taskDescriptionPreview(task.markdownContent), priority: task.priority },
  ])), [tasks]);
  const { setNodeRef: setTimelineDropRef } = useDroppable({
    id: "timeline-grid-drop",
    data: { zone: "timeline" },
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastNowRequest = useRef(returnToNowRequest);
  const lastScale = useRef(pixelsPerMinute);
  const spacious = dates.length === 1 && pixelsPerMinute > PX_PER_MINUTE;
  const hourHeight = pixelsPerMinute * 60;
  /** The date range the scroll anchor was last applied to. */
  const anchoredRangeRef = useRef<string | null>(null);
  const suppressTaskOpenRef = useRef(false);
  const tappedBlockRef = useRef<string | null>(null);
  const suppressQuickCreateRef = useRef(false);
  const [now, setNow] = useState(() => new Date());
  const [interactionError, setInteractionError] = useState<string | null>(null);
  const [quickCreate, setQuickCreate] = useState<QuickCreateState | null>(null);
  const projectsQuery = useProjects();
  const [quickCreateError, setQuickCreateError] = useState<string | null>(null);

  const [mergeTarget, setMergeTarget] = useState<TimeBlock | null>(null);
  const [carryoverOpen, setCarryoverOpen] = useState(false);

  const scheduleAction = useUserScheduleAction();
  const mergeSplitGroup = useMergeSplitGroup();
  const updateBlock = useUpdateTimeBlock();
  const createScheduledTask = useCreateScheduledTask();
  const preferences = useAppPreferences();
  const allBlocksQuery = useAllTimeBlocks();
  const draftLate = !!quickCreate && quickCreate.minutes + quickCreate.duration > LAST_VALID_MINUTE;
  const draftDate = quickCreate?.repeatEnabled && quickCreate.repeatMode === "custom"
    ? quickCreate.repeatStartDate ?? quickCreate.date : quickCreate?.date ?? "";
  const draftLeft = dates.length === 1 || dates.indexOf(draftDate) < dates.length / 2;
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!quickCreate || !node) return;
    const top = quickCreate.minutes * pixelsPerMinute;
    const bottom = Math.min(quickCreate.minutes + quickCreate.duration, LAST_VALID_MINUTE) * pixelsPerMinute;
    if (top < node.scrollTop || bottom > node.scrollTop + node.clientHeight) {
      node.scrollTop = Math.max(0, top - node.clientHeight * .22);
    }
  }, [quickCreate?.minutes, quickCreate?.duration, pixelsPerMinute]);

  const quickCreateEditorKeyRef = useRef(0);
  const quickCreateMarkdownReaderRef = useRef<(() => string) | null>(null);
  const registerQuickCreateMarkdownReader = useCallback((reader: (() => string) | null) => {
    quickCreateMarkdownReaderRef.current = reader;
  }, []);
  const todayDate = toDateStr(now);
  const carryover = selectCarryover(allBlocksQuery.data ?? [], todayDate);
  const topLevel = blocks.filter((block) => visibleBlockIds.has(block.id));
  const sourceById = new Map(topLevel.map(block => [block.id, block]));

  function suppressTaskOpen() {
    suppressTaskOpenRef.current = true;
    window.setTimeout(() => {
      suppressTaskOpenRef.current = false;
    }, 250);
  }

  const {
    drag,
    dragInsertTarget,
    handleMoveStart,
    handleResizeStart,
    handlePointerMove,
    handlePointerUp,
    cancelBlockInteraction,
  } = useTimelineBlockInteraction({
    pixelsPerMinute,
    blocks,
    visibleBlocks: topLevel,
    moveTimeBlock: async ({ id, newStart, newEnd }) => {
      const result = await scheduleAction.mutateAsync({
        type: "move",
        blockId: id,
        newStart,
        newEnd,
      });
      onUndoableOperation(result.id);
      return result;
    },
    resizeTimeBlock: async ({ id, newEnd }) => {
      const result = await scheduleAction.mutateAsync({
        type: "resize",
        blockId: id,
        newEnd,
      });
      onUndoableOperation(result.id);
      return result;
    },
    insertTimeBlock: async (input) => {
      const result = await scheduleAction.mutateAsync({ type: "insert", ...input });
      onUndoableOperation(result.id);
      return result;
    },
    onInteractionError: (error) => setInteractionError(errorMessage(error)),
    onCommitStart: suppressTaskOpen,
    onTapBlock: (id, trigger) => {
      if (suppressTaskOpenRef.current) return;
      const block = blocks.find(value => value.id === id);
      if (!block) return;
      tappedBlockRef.current = id;
      requestAnimationFrame(() => { if (tappedBlockRef.current === id) tappedBlockRef.current = null; });
      setQuickCreate(null);
      onSelectBlock(block.id);
      onSelectTask(block.taskId, trigger, block.id);
    },
  });

  const {
    emptyGridSelection,
    insertModeTarget,
    insertSelection,
    beginInsertMode: beginGridInsertMode,
    handleEmptyGridPointerDown,
    handleEmptyGridPointerMove,
    handleEmptyGridPointerUp,
    handleInsertSelectionStart,
    handleInsertSelectionMove,
    handleInsertSelectionUp,
    cancelEmptyGridSelection,
    cancelInsertMode: clearInsertMode,
    cancelGridSelection,
  } = useTimelineGridSelection({
    pixelsPerMinute,
    isBlockDragActive: !!drag,
    isQuickCreateSuppressed: () => suppressQuickCreateRef.current,
    onOpenQuickCreate: ({ date, minutes, duration, insertIntoBlockId }) => {
      openQuickCreate(date, minutes, duration, insertIntoBlockId);
    },
    onInteractionError: setInteractionError,
    onCommitStart: suppressTaskOpen,
  });

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const rangeKey = dates.join("|");
    // The anchor is applied once per date range. React StrictMode runs
    // effects twice in development, and a second write would land after the
    // user (or a test) had already scrolled, silently resetting the position.
    if (anchoredRangeRef.current === rangeKey) return;
    anchoredRangeRef.current = rangeKey;
    const now = new Date();
    const localToday = toDateStr(now);
    // Anchor before paint so a pending frame cannot undo a hill click.
    if (dates.includes(localToday)) centerCurrentTime(scroller, now, pixelsPerMinute);
    else scroller.scrollTop = 8 * 60 * pixelsPerMinute;
  }, [dates.join("|")]);

  // Preserve the visible minute when density changes; never commit a pointer
  // interaction using two different time scales.
  useEffect(() => {
    const previous = lastScale.current;
    if (previous === pixelsPerMinute) return;
    lastScale.current = pixelsPerMinute;
    cancelBlockInteraction("density-change");
    cancelGridSelection();
    const scroller = scrollRef.current;
    if (scroller) {
      const minute = (scroller.scrollTop + scroller.clientHeight / 2) / previous;
      scroller.scrollTop = minute * pixelsPerMinute - scroller.clientHeight / 2;
    }
  }, [pixelsPerMinute]);

  useEffect(() => {
    if (returnToNowRequest === undefined || returnToNowRequest === lastNowRequest.current) return;
    lastNowRequest.current = returnToNowRequest;
    returnToNow();
  }, [returnToNowRequest]);

  useEffect(() => {
    if (trialPreviewStart === undefined || !trialPreview || dates.length !== 1) return;
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollTop = trialPreviewStart * pixelsPerMinute - scroller.clientHeight * .42;
  }, [trialPreviewStart, pixelsPerMinute, dates.join("|"), !!trialPreview]);

  useEffect(() => {
    if (!searchTargetId || !blocks.some((block) => block.id === searchTargetId)) return;
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => {
      const card = scrollRef.current?.querySelector<HTMLElement>(`[data-block-card="${CSS.escape(searchTargetId)}"]`);
      if (!card) return;
      card.scrollIntoView({ block: "center", inline: "nearest" });
      onSelectBlock(searchTargetId);
      onSearchLocated();
    }));
    return () => cancelAnimationFrame(frame);
  }, [searchTargetId, blocks, onSearchLocated, onSelectBlock]);

  useEffect(() => {
    const cancelPointerInteraction = () => {
      cancelBlockInteraction("window-blur");
      cancelGridSelection();
    };
    window.addEventListener("blur", cancelPointerInteraction);
    return () => window.removeEventListener("blur", cancelPointerInteraction);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const cancelInsertModeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !insertModeTarget) return;
      clearInsertMode();
      setInteractionError(null);
    };
    window.addEventListener("keydown", cancelInsertModeOnEscape);
    return () =>
      window.removeEventListener("keydown", cancelInsertModeOnEscape);
  }, [insertModeTarget]);

  function openQuickCreate(
    date: string,
    minutes: number,
    duration?: number,
    insertIntoBlockId: string | null = null,
  ) {
    if (!quickCreate) quickCreateEditorKeyRef.current += 1;
    setQuickCreate((current) => {
      if (current) {
        return {
          ...current,
          date,
          minutes: Math.max(0, Math.min(minutes, LAST_VALID_MINUTE - SNAP_MINUTES)),
          insertIntoBlockId,
          ...(duration === undefined ? {} : { duration }),
        };
      }
      const initialDuration = duration ?? preferences.data?.defaultDurationMinutes ?? 60;
      return {
        date,
        minutes: Math.max(0, Math.min(minutes, LAST_VALID_MINUTE - SNAP_MINUTES)),
        title: "",
        markdownContent: "",
        showDetails: false,
        priority: 0,
        tags: "",
        duration: initialDuration,
        kind: preferences.data?.defaultTimeBlockKind ?? "focus",
        repeatEnabled: false,
        repeatMode: "custom",
        weekdays: weekdayBit(date),
        repeatEndDate: "",
        repeatInterval: "1",
        repeatMaxOccurrences: "",
        insertIntoBlockId,
        projectId: null,
        projectName: undefined,
      };
    });
    setQuickCreateError(null);
    onSelectBlock(null);
  }

  function beginInsertMode(block: TimeBlock) {
    setQuickCreate(null);
    setQuickCreateError(null);
    beginGridInsertMode(block);
    onSelectBlock(block.id);
  }

  async function copyBlockToTimeline(block: TimeBlock) {
    if (createScheduledTask.isPending) return;
    const slot = findCopySlot(allBlocksQuery.data ?? blocks, block);
    if (!slot) {
      const message = "没有找到足够长的空档来放置副本";
      setInteractionError(message);
      toast.error(message);
      return;
    }
    try {
      const result = await createScheduledTask.mutateAsync({
        title: block.taskTitle,
        markdownContent: "",
        status: "pending",
        priority: 0,
        tags: [],
        projectId: block.project?.id ?? null,
        startAt: dateTimeFromMinutes(slot.date, slot.startMinutes),
        endAt: dateTimeFromMinutes(slot.date, slot.endMinutes),
        kind: block.kind,
        recurrence: null,
        insertIntoBlockId: null,
      });
      setInteractionError(null);
      onSelectBlock(result.timeBlock.id);
      toast.success(
        `已复制到 ${slot.date} ${formatMinutes(slot.startMinutes)}`,
      );
    } catch (error) {
      const message = formatErrorMessage(error, "复制失败");
      setInteractionError(message);
      toast.error(message);
    }
  }

  function openQuickCreateFromHeader() {
    const now = new Date();
    const minutes = dates.includes(todayDate)
      ? Math.round((now.getHours() * 60 + now.getMinutes()) / SNAP_MINUTES) *
        SNAP_MINUTES
      : 9 * 60;
    const safeMinutes = Math.max(0, Math.min(LAST_VALID_MINUTE - SNAP_MINUTES, minutes));
    openQuickCreate(dates[0], safeMinutes);
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop =
          Math.max(0, safeMinutes - 60) * pixelsPerMinute;
      }
    });
  }
  useEffect(()=>{if(createRequested){openQuickCreateFromHeader();onCreateHandled?.();}},[createRequested]);


  async function submitQuickCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!quickCreate || createScheduledTask.isPending) return;
    const title = quickCreate.title.trim();
    if (!title) {
      setQuickCreateError("请输入日程名称");
      return;
    }
    if (
      !quickCreate.insertIntoBlockId &&
      quickCreate.repeatEnabled &&
      (quickCreate.repeatMode === "weekly" || (quickCreate.repeatMode === "custom" && (quickCreate.repeatCadence ?? "weekly") === "weekly")) &&
      weekdaysFor(quickCreate.repeatMode, quickCreate.weekdays) === 0
    ) {
      setQuickCreateError("请至少选择一个重复星期");
      return;
    }
    if (draftLate) return;
    const startMinutes = quickCreate.minutes;
    const scheduleDate = draftDate;
    try {
      await createScheduledTask.mutateAsync({
        title,
        markdownContent: quickCreateMarkdownReaderRef.current?.() ?? quickCreate.markdownContent,
        status: "pending",
        priority: quickCreate.priority,
        tags: [...new Set(quickCreate.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))],
        projectId: quickCreate.projectId,
        projectName: quickCreate.projectId ? null : quickCreate.projectName ?? null,
        startAt: dateTimeFromMinutes(scheduleDate, startMinutes),
        endAt: dateTimeFromMinutes(
          scheduleDate,
          startMinutes + quickCreate.duration,
        ),
        kind: quickCreate.kind,
        recurrence:
          quickCreate.repeatEnabled && !quickCreate.insertIntoBlockId
            ? {
                enabled: true,
                interval: quickCreate.repeatMode === "custom" ? Number(quickCreate.repeatInterval) : 1,
                maxOccurrences: quickCreate.repeatMaxOccurrences ? Number(quickCreate.repeatMaxOccurrences) : null,
                cadence: quickCreate.repeatMode === "custom" ? quickCreate.repeatCadence ?? "weekly" : quickCreate.repeatMode === "workdays" ? "weekly" : quickCreate.repeatMode,
                weekdays: weekdaysFor(
                  quickCreate.repeatMode,
                  quickCreate.weekdays,
                ),
                startTime: timeOfMinutes(startMinutes),
                endTime: timeOfMinutes(startMinutes + quickCreate.duration),
                startDate: scheduleDate,
                endDate: quickCreate.repeatEndDate || null,
              }
            : null,
        insertIntoBlockId: quickCreate.insertIntoBlockId,
      });
      if (quickCreate.insertIntoBlockId) setInteractionError(null);
      setQuickCreate(null);
      setQuickCreateError(null);
    } catch (err) {
      setQuickCreateError(errorMessage(err));
    }
  }

  async function deleteArrangement(block: TimeBlock, scope:"this"|"future"="this") {
    try {
      const result = await scheduleAction.mutateAsync(block.scheduleRuleId && block.instanceId ? {type:"delete_occurrence",instanceId:block.instanceId,scope} : { type: "delete", blockId: block.id });
      onUndoableOperation(result.id);
      onSelectBlock(null);
      setInteractionError(null);
    } catch (error) { setInteractionError(errorMessage(error)); }
  }

  function suppressQuickCreate() {
    suppressQuickCreateRef.current = true;
    window.setTimeout(() => {
      suppressQuickCreateRef.current = false;
    }, 450);
  }

  async function updateBlockSafely(
    id: string,
    input: { kind?: TimeBlockKind; status?: TimeBlockStatus },
  ) {
    const changingCompletion = input.status === "planned" || input.status === "completed";
    try {
      if (input.status === "planned" || input.status === "completed") {
        recordTimelineDiagnostic("complete.save.start", { status: input.status });
        const result = await scheduleAction.mutateAsync({
          type: "complete",
          blockId: id,
          status: input.status,
        });
        recordTimelineDiagnostic("complete.save.result", { ok: true });
        onUndoableOperation(result.id);
      } else {
        await updateBlock.mutateAsync({ id, ...input });
      }
      setInteractionError(null);
    } catch (err) {
      if (changingCompletion) recordTimelineDiagnostic("complete.save.result", { ok: false });
      setInteractionError(errorMessage(err));
    }
  }

  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const showsToday = dates.includes(todayDate);
  const dayToday = showsToday && dates.length === 1;
  const occupied = dayToday ? blocks.flatMap(block => {
    const layout = dayLayoutBlock(todayDate, block);
    return layout ? [{ id: block.id, start: minutesOfDateTime(layout.startAt), end: minutesOfDateTime(layout.endAt) }] : [];
  }) : [];
  const gap = dayToday ? freeWindows(currentMinutes, occupied)[0] : undefined;
  const available = gap?.start === currentMinutes ? gap.end - currentMinutes : 0;
  const current = occupied.find(b => visibleBlockIds.has(b.id) && b.start <= currentMinutes && currentMinutes < b.end
    && sourceById.get(b.id)?.status === "planned" && sourceById.get(b.id)?.taskStatus !== "completed");
  const [focusId, setFocusId] = useState<string | null>(null);
  const focusing = !!focusId && focusId === current?.id;
  useEffect(() => {
    if (!focusing) { setFocusId(null); return; }
    const exit = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"],[role="menu"]')) setFocusId(null);
    };
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [focusing]);
  const nextBlock = showsToday ? sortBlocksChronologically(topLevel.filter((block) =>
    block.status === "planned" &&
    block.taskStatus !== "completed" &&
    block.taskStatus !== "cancelled" &&
    dateOfDateTime(block.startAt) === todayDate &&
    minutesOfDateTime(block.startAt) > currentMinutes,
  ))[0] : undefined;

  function returnToNow() {
    const current = new Date();
    setNow(current);
    if (!dates.includes(toDateStr(current))) {
      onNavigateDate(toDateStr(current));
      return;
    }
    if (scrollRef.current) {
      centerCurrentTime(scrollRef.current, current, pixelsPerMinute);
    }
  }

  function openUpcoming(block: TimeBlock, trigger: HTMLButtonElement) {
    const card = scrollRef.current?.querySelector<HTMLElement>(`[data-block-card="${CSS.escape(block.id)}"]`);
    card?.scrollIntoView({ block: "center", inline: "nearest" });
    onSelectTask(block.taskId, trigger, block.id);
  }
  // Keep the 14px badge inside the day without shifting the line or drag grid.
  const lineY = currentMinutes * pixelsPerMinute;
  const badgeY = Math.max(7, Math.min(lineY, 24 * hourHeight - 7));
  const nowIndicator = (
    <div
      data-current-time-indicator
      className={`pointer-events-none absolute inset-x-0 ${dates.length === 1 ? "z-[5]" : "z-30"}`}
      style={{ top: lineY }}
    >
      <div role="img" aria-label={`当前时间，${timeOfMinutes(currentMinutes)}`} className="h-px bg-danger/80" />
      {available >= 30 && onTrial && !trialPreview && <button type="button"
        onPointerDown={event => event.stopPropagation()}
        onClick={onTrial}
        className={`pointer-events-auto absolute left-2 rounded-full bg-surface px-3 py-1 text-xs font-medium text-break-block-ink hover:underline focus-visible:ring-2 focus-visible:ring-accent ${spacious && currentMinutes >= 15 ? "bottom-1" : "top-1"}`}>
        可用 {formatOverdueDuration(available)} · 试排
      </button>}
      <span aria-hidden="true" style={{ top: badgeY - lineY }} className="absolute left-0 -translate-y-1/2 rounded-sm bg-danger px-1 py-0.5 text-[10px] font-semibold leading-none text-surface tabular-nums">
        {timeOfMinutes(currentMinutes)}
      </span>
    </div>
  );
  return (
    <div className="relative flex h-full flex-1 flex-col overflow-hidden bg-surface">
      {(returnToNowRequest === undefined || current || onReplan || nextBlock || (available > 0 && available < 30 && onTrial)) && <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-line/70 px-3">
        {returnToNowRequest === undefined && <Button size="sm" variant="ghost" className="min-h-10 shrink-0 text-ink-muted" onClick={returnToNow}>回到现在</Button>}
        {current && <Button size="sm" variant="ghost" className="shrink-0 text-break-block-ink" aria-pressed={focusing}
          onClick={() => setFocusId(focusing ? null : current.id)}>{focusing ? "退出专注" : "专注显示"}</Button>}
        {available > 0 && available < 30 && onTrial && <Button size="xs" variant="ghost" className="shrink-0 text-break-block-ink" onClick={onTrial}>可用 {available} 分钟</Button>}
        {onReplan && <Button size="sm" variant="ghost" onClick={onReplan}>今日重排</Button>}
        {nextBlock && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto min-h-10 min-w-0 shrink gap-2 overflow-hidden text-ink-muted"
            aria-label={`下一项，${formatClock(nextBlock.startAt)}，${nextBlock.taskTitle}`}
            onClick={(event) => openUpcoming(nextBlock, event.currentTarget)}
          >
            <span className="shrink-0">下一项</span>
            <span className="shrink-0 tabular-nums">{formatClock(nextBlock.startAt)}</span>
            <span className="truncate font-medium text-ink">{nextBlock.taskTitle}</span>
          </Button>
        )}
      </div>}
      {dates.length>1 && <div data-timeline-header className="flex h-9 shrink-0 border-b border-line/70 bg-surface text-xs" style={{paddingLeft:TIME_LABEL_WIDTH}}>
        {dates.map((date, index) => (
          <div key={date} id={`timeline-date-${date}`} title={date} className={`@container min-w-0 flex-1 truncate py-2 text-center ${index ? "border-l border-line/60" : ""}`}>
            {date.slice(5)} <span className="hidden text-ink-muted @[64px]:inline">{new Date(date + "T12:00:00").toLocaleDateString("zh-CN", { weekday: "short" })}</span>
          </div>
        ))}
      </div>}

      <Presence>{interactionError&&<MotionError key="timeline-error"><div role="alert" className="border-b border-danger/20 bg-danger/5 px-4 py-2 text-xs text-danger">{interactionError}</div></MotionError>}</Presence>
      <Presence>
        {!hideCarryover && carryover.totalCount > 0 && (
          <MotionItem
            key="carryover-bar"
            initial={animateChanges ? "hidden" : false}
            data-carryover-bar
            className="shrink-0 border-b border-line bg-carryover"
          >
            <div className="flex min-h-8 items-center">
              <button
                type="button"
                onClick={() => setCarryoverOpen((open) => !open)}
                data-static-press
                className="flex min-h-10 w-full cursor-pointer items-center gap-1.5 px-3 text-left text-xs font-medium text-danger outline-none transition-[color,background-color,box-shadow] hover:bg-danger/5 hover:text-danger/80 focus-visible:shadow-[inset_0_0_0_2px_var(--ring-danger-30)]"
                aria-expanded={carryoverOpen}
              >
                <MotionIconSwap stateKey={carryoverOpen ? "open" : "closed"}>
                  {carryoverOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </MotionIconSwap>
                遗留事项（{carryover.totalCount}）
              </button>
            </div>
            <MotionCollapse present={carryoverOpen}>
              <div className="max-h-44 overflow-y-auto px-3 pb-2.5">
                <Presence>
                  {carryover.groups.map((group) => (
                    <MotionItem key={group.date} className="mb-2 last:mb-0">
                      <div className="mb-1 text-[11px] font-medium text-ink-faint">
                        {formatDateHeading(group.date)}
                      </div>
                      <div className="flex flex-col gap-1">
                        <Presence>
                          {group.items.map((item) => (
                            <CarryoverItem
                              key={item.id}
                              item={item}
                              today={todayDate}
                              onSelect={(trigger) => {
                                onSelectBlock(item.id);
                                onNavigateDate(dateOfDateTime(item.startAt));
                                onSelectTask(item.taskId, trigger, item.id);
                              }}
                              onComplete={() =>
                                updateBlockSafely(item.id, {
                                  status: "completed",
                                })
                              }
                            />
                          ))}
                        </Presence>
                      </div>
                    </MotionItem>
                  ))}
                </Presence>
              </div>
            </MotionCollapse>
          </MotionItem>
        )}
      </Presence>

      <div ref={scrollRef} data-timeline-scroll className="flex-1 overflow-auto">
        <div
          ref={(node) => {
            gridRef.current = node;
            setTimelineDropRef(node);
          }}
          data-timeline-grid
          className="relative flex"
          style={{ height: MINUTES_PER_DAY * pixelsPerMinute }}
          onPointerMove={(event) => {
            if (event.target === event.currentTarget) handlePointerMove(event);
          }}
          onPointerUp={(event) => {
            if (event.target === event.currentTarget) void handlePointerUp(event);
          }}
          onPointerCancel={() => {
            cancelBlockInteraction("pointer-cancel");
            cancelGridSelection();
          }}
        >
          <div
            className="relative shrink-0"
            style={{ width: TIME_LABEL_WIDTH }}
          >
            {HOURS.filter(h => dates.length !== 1 || dates[0] !== todayDate || Math.abs(h * 60 - currentMinutes) >= 15).map((h) => (
              <div
                key={h}
                className={`absolute right-2 text-xs tabular-nums text-ink-muted ${h === 0 ? "pt-0.5" : "-translate-y-1/2"}`}
                style={{ top: h * hourHeight }}
              >
                {String(h).padStart(2, "0")}:00
              </div>
            ))}
          </div>

          <div
            className="relative flex min-w-0 flex-1"
            style={
              dates.length === 1
                ? { maxWidth: 1800, marginInline: "auto" }
                : undefined
            }
          >
            {dates.map((date, di) => {
              const dayTop = sortBlocksChronologically(
                topLevel.filter((b) => {
                  if (drag?.kind === "move" && drag.blockId === b.id) {
                    return drag.targetDate === date;
                  }
                  return dates.length === 1 || dateOfDateTime(b.startAt) === date;
                }).map(b => dates.length === 1 ? dayLayoutBlock(date, b) : b)
                  .filter((b): b is TimeBlock => b !== null),
              );
              const lanes = assignLanes(dayTop);
              const joinedMinutes = new Set<number>();
              if (drag?.kind === "move" && drag.hasMoved && drag.targetDate === date) {
                for (const block of dayTop) {
                  if (block.id === drag.blockId) continue;
                  if (minutesOfDateTime(block.endAt) === drag.startMinutes) joinedMinutes.add(drag.startMinutes);
                  if (minutesOfDateTime(block.startAt) === drag.endMinutes) joinedMinutes.add(drag.endMinutes);
                }
              }
              const selectedRange =
                emptyGridSelection?.date === date && emptyGridSelection.hasMoved
                  ? selectionRangeFromMinutes(
                      emptyGridSelection.anchorMinutes,
                      emptyGridSelection.currentMinutes,
                    )
                  : null;
              return (
                <div
                  key={date}
                  data-day-column={date}
                  role="group"
                  aria-labelledby={`timeline-date-${date}`}
                  onPointerDown={(e) => handleEmptyGridPointerDown(e, date)}
                  onPointerMove={handleEmptyGridPointerMove}
                  onPointerUp={handleEmptyGridPointerUp}
                  onPointerCancel={cancelEmptyGridSelection}
                  className={`relative min-w-0 flex-1 select-none ${di > 0 ? "border-l border-line" : ""}`}
                >
                  {HOURS.map((h) => (
                    <div
                      key={h}
                      className="absolute inset-x-0 border-t border-line/60"
                      style={{ top: h * hourHeight }}
                    />
                  ))}
                  {spacious && HOURS.map(h => (
                    <div key={`half-${h}`} aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line/40"
                      style={{ top: h * hourHeight + hourHeight / 2 }} />
                  ))}
                  {date === todayDate && nowIndicator}
                  {dates.length === 1 && trialPreview}
                  {[...joinedMinutes].map((minute) => (
                    <div
                      key={minute}
                      data-timeline-join-guide
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-1 z-50 -translate-y-1/2 border-t border-accent"
                      style={{ top: minute * pixelsPerMinute }}
                    />
                  ))}

                  {dayTop.length === 0 && draftDate !== date && (
                    <div
                      data-timeline-empty-state
                      className="pointer-events-none absolute inset-x-0 top-24 flex flex-col items-center gap-1.5 text-center"
                    >
                      <span className="text-sm text-ink-faint">{filterActive && blocks.some((block) => dayLayoutBlock(date, block)) ? "没有符合筛选条件的安排" : "这一天还没有安排"}</span>
                      <span className="text-xs text-ink-faint/70">
                        在空白处拖选一段时间，或从左侧收件箱把任务拖进来
                      </span>
                      {dayToday && !occupied.length && onTrial && <div className="pointer-events-auto flex gap-2" onPointerDown={event => event.stopPropagation()}>
                        <Button size="xs" variant="outline" onClick={onTrial}>挑一件试排</Button>
                        <Button size="xs" variant="ghost" onClick={onQuiet}>留白</Button>
                      </div>}
                    </div>
                  )}

                  <Presence>
                    {dayTop.map((layoutBlock) => {
                      // Only day-local geometry may use the midnight-clipped times.
                      const block = sourceById.get(layoutBlock.id)!;
                      const clipped = block !== layoutBlock;
                      const lane = lanes.get(block.id) ?? {
                        index: 0,
                        count: 1,
                      };
                      const w = `calc(${100 / lane.count}% - ${8 / lane.count}px)`;
                      const left = `calc(${(100 / lane.count) * lane.index}% + ${4 / lane.count}px)`;
                      const dragged = drag?.blockId === block.id;
                      const previewTop =
                        dragged && drag
                          ? drag.startMinutes * pixelsPerMinute
                          : topForTime(layoutBlock.startAt, pixelsPerMinute);
                      const previewHeight =
                        dragged && drag
                          ? (drag.endMinutes - drag.startMinutes) *
                            pixelsPerMinute
                          : heightForBlock(layoutBlock.startAt, layoutBlock.endAt, pixelsPerMinute);
                      const displayBlock =
                        dragged && drag
                          ? {
                              ...block,
                              startAt: dateTimeFromMinutes(
                                drag.targetDate,
                                drag.startMinutes,
                              ),
                              endAt: dateTimeFromMinutes(
                                drag.targetDate,
                                drag.endMinutes,
                              ),
                            }
                          : block;
                      const isDragInsertTarget = dragInsertTarget === block.id;
                      const isInsertModeTarget = insertModeTarget === block.id;
                      const insertRange =
                        insertSelection?.targetBlockId === block.id &&
                        insertSelection.hasMoved
                          ? selectionRangeFromMinutes(
                              insertSelection.anchorMinutes,
                              insertSelection.currentMinutes,
                            )
                          : null;
                      return (
                        <MotionItem
                          key={block.id}
                          data-block
                          data-motion-block
                          className={`absolute z-10 ${focusing && focusId !== block.id ? "brightness-95 saturate-0 [&:not(:hover):not(:focus-within)]:opacity-40!" : ""}`}
                          variants={overlayVariants}
                          layout={false}
                          initial={animateChanges ? "hidden" : false}
                          style={{
                            top: previewTop,
                            left,
                            width: w,
                            height: previewHeight,
                          }}
                        >
                          <BlockCard
                            spacious={spacious}
                            block={displayBlock}
                            description={taskDetails.get(block.taskId)?.description}
                            priority={taskDetails.get(block.taskId)?.priority}
                            top={0}
                            height={previewHeight}
                            width="100%"
                            onCopy={clipped ? undefined : () => {
                              void copyBlockToTimeline(block);
                            }}
                            left={0}
                            selected={selectedBlockId === block.id}
                            dragging={dragged}
                            onPointerDown={clipped ? undefined : (e) =>
                              isInsertModeTarget
                                ? handleInsertSelectionStart(e, block)
                                : handleMoveStart(e, block)
                            }
                            onResizePointerDown={clipped ? undefined : (e) =>
                              handleResizeStart(e, block)
                            }
                            onPointerMove={(e) =>
                              isInsertModeTarget
                                ? handleInsertSelectionMove(e, block)
                                : handlePointerMove(e)
                            }
                            onPointerUp={(e) =>
                              isInsertModeTarget
                                ? handleInsertSelectionUp(e, block)
                                : handlePointerUp(e)
                            }
                            onSelect={() => {
                              if (suppressTaskOpenRef.current) return;
                              setQuickCreate(null);
                              onSelectBlock(block.id);
                            }}
                            onClick={(event) => {
                              if (suppressTaskOpenRef.current) return;
                              if (event.type === "click" && tappedBlockRef.current === block.id) { tappedBlockRef.current = null; return; }
                              setQuickCreate(null);
                              onSelectTask(block.taskId, event.currentTarget, block.id);
                            }}
                            onToggleCompleted={() =>
                              updateBlockSafely(block.id, {
                                status:
                                  block.status === "completed"
                                    ? "planned"
                                    : "completed",
                              })
                            }
                            onChangeKind={(kind) =>
                              updateBlockSafely(block.id, { kind })
                            }
                            onInsert={clipped ? undefined : () => beginInsertMode(block)}
                            onMerge={
                              block.splitGroupId
                                ? () => setMergeTarget(block)
                                : undefined
                            }
                            onDelete={() => void deleteArrangement(block)}
                            onDeleteFuture={() => void deleteArrangement(block,"future")}
                            onMenuInteraction={suppressQuickCreate}
                            now={now}
                          />
                          {isDragInsertTarget && drag && <SplitPreview block={block} range={drag} pixelsPerMinute={pixelsPerMinute} />}
                          {isInsertModeTarget && (
                            <div className="pointer-events-none absolute inset-0 z-30 rounded-lg border-2 border-dashed border-accent/70 bg-accent/5">
                              <span className="absolute left-2 top-2 rounded bg-accent-solid px-1.5 py-0.5 text-[10px] font-medium text-white">
                                拖选要插入的时段
                              </span>
                              {insertRange && <SplitPreview block={block} range={insertRange} pixelsPerMinute={pixelsPerMinute} />}
                            </div>
                          )}
                        </MotionItem>
                      );
                    })}
                  </Presence>

                  <Presence>
                    {selectedRange && (
                      <MotionItem
                        key="empty-grid-selection"
                        data-empty-grid-selection
                        className="pointer-events-none absolute inset-x-1 z-20 rounded-lg border border-accent/50 bg-accent/15 shadow-[0_8px_20px_var(--shadow-drop-12)]"
                        style={{
                          top: selectedRange.startMinutes * pixelsPerMinute,
                          height:
                            (selectedRange.endMinutes -
                              selectedRange.startMinutes) *
                            pixelsPerMinute,
                        }}
                      >
                        <span className="absolute left-1.5 top-1 rounded bg-accent-solid px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white shadow-sm">
                          {timeOfMinutes(selectedRange.startMinutes)} –{" "}
                          {timeOfMinutes(selectedRange.endMinutes)} ·{" "}
                          {selectedRange.endMinutes -
                            selectedRange.startMinutes}{" "}
                          分钟
                        </span>
                      </MotionItem>
                    )}
                  </Presence>

                  {pendingDrop?.date === date && (
                    <div
                      data-pending-drop
                      className="pointer-events-none absolute inset-x-1 z-30 overflow-hidden rounded-lg border border-dashed border-accent bg-accent/10 p-1"
                      style={{
                        top: pendingDrop.minutes * pixelsPerMinute,
                        height:
                          (pendingDrop.durationMinutes ?? 60) * pixelsPerMinute,
                      }}
                    >
                      <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-ink">
                        {timeOfMinutes(pendingDrop.minutes)}–{timeOfMinutes(pendingDrop.minutes + (pendingDrop.durationMinutes ?? 60))}
                      </span>
                    </div>
                  )}
                  {quickCreate ? draftDate === date && (
                    <DraftBlock start={quickCreate.minutes} scale={pixelsPerMinute} title={quickCreate.title}
                      end={Math.min(LAST_VALID_MINUTE, quickCreate.minutes + quickCreate.duration)}
                      late={draftLate} compact={dates.length === 1}/>
                  ) : <EditorPreview date={date} scale={pixelsPerMinute}/>}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {quickCreate && dates.includes(quickCreate.date) && (
        <Popover open onOpenChange={open => {
          if (!open) { setQuickCreate(null); setQuickCreateError(null); }
        }}>
          <PopoverAnchor asChild>
            <div className="pointer-events-none absolute top-4 h-px w-px" style={draftLeft ? {right: "6%"} : {left: "6%"}} />
          </PopoverAnchor>
          <PopoverContent side={draftLeft ? "left" : "right"} align="start" data-quick-editor
            aria-label="新建日程" className="w-[min(404px,calc(100vw-32px))] p-0"
            onFocusOutside={event => {
              if (document.querySelector("[data-repeat-dialog], [data-project-combobox], [data-picker-panel]")) event.preventDefault();
            }}
            onEscapeKeyDown={event => {
              if (event.isComposing || document.querySelector('[data-picker-panel][data-motion-state="present"]') ||
                quickCreate.title.trim() || (quickCreateMarkdownReaderRef.current?.() ?? quickCreate.markdownContent).trim()) event.preventDefault();
            }}
            onPointerDownOutside={event => {
              const target = event.target as Element | null;
              if (target?.closest("[data-radix-select-content], [data-picker-panel], [data-project-combobox]") ||
                quickCreate.title.trim() || (quickCreateMarkdownReaderRef.current?.() ?? quickCreate.markdownContent).trim()) event.preventDefault();
            }}
          >
            <form className="flex max-h-[calc(100dvh-40px)] flex-col" onSubmit={submitQuickCreate}
              onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
              <div className="min-h-0 overflow-y-auto px-5 pb-2 pt-4">
                <div className="mb-2 text-sm font-semibold">新建日程</div>
                <Input
                  autoFocus className="border-transparent bg-transparent px-1 text-xl font-semibold shadow-none"
                  value={quickCreate.title}
                  onChange={(e) =>
                    setQuickCreate({
                      ...quickCreate,
                      title: e.target.value,
                    })
                  }
                  placeholder="日程名称"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
                  }}
                  aria-invalid={
                    !!quickCreateError && !quickCreate.title.trim()
                  }
                />
                <ScheduleRange date={draftDate} start={quickCreate.minutes} duration={quickCreate.duration}
                  blocks={allBlocksQuery.data ?? blocks} insert={!!quickCreate.insertIntoBlockId}
                  onChange={(minutes,duration) => {
                    setQuickCreateError(null);
                    setQuickCreate({...quickCreate, minutes, duration});
                  }} />
                <div className="mt-3 flex min-w-0 items-center gap-1">
                  <ProjectCombobox
                    compact className="min-w-0 flex-1"
                    value={quickCreate.projectId}
                    pendingName={quickCreate.projectId ? undefined : quickCreate.projectName}
                    projects={projectsQuery.data ?? []}
                    ariaLabel="日程项目"
                    onChange={(projectId, projectName) =>
                      setQuickCreate({
                        ...quickCreate,
                        projectId,
                        projectName,
                      })
                    }
                  />
                  <Select
                    compact className="w-[86px] border-transparent bg-transparent shadow-none"
                    ariaLabel="日程类型"
                    value={quickCreate.kind}
                    onValueChange={(value) =>
                      setQuickCreate({
                        ...quickCreate,
                        kind: value as TimeBlockKind,
                      })
                    }
                    options={[
                      {
                        value: "focus",
                        label: "专注",
                        tone: "accent",
                      },
                      {
                        value: "meeting",
                        label: "会议",
                        tone: "warning",
                      },
                      {
                        value: "interruption",
                        label: "中断",
                        tone: "danger",
                      },
                      {
                        value: "break",
                        label: "休息",
                        tone: "success",
                      },
                      {
                        value: "routine",
                        label: "日常",
                        tone: "neutral",
                      },
                    ]}
                  />
                  {!quickCreate.insertIntoBlockId && <div className="flex w-[108px] min-w-0 items-center">
                    <RepeatSettings
                      compact
                      className="min-w-0 flex-1 border-transparent bg-transparent shadow-none"
                      preset={quickCreate.repeatEnabled ? quickCreate.repeatMode : "none"}
                      draft={{
                        cadence: quickCreate.repeatMode === "custom" ? quickCreate.repeatCadence ?? "weekly" : quickCreate.repeatMode === "workdays" ? "weekly" : quickCreate.repeatMode,
                        interval: quickCreate.repeatInterval,
                        weekdays: weekdaysFor(quickCreate.repeatMode, quickCreate.weekdays),
                        startDate: quickCreate.repeatStartDate ?? quickCreate.date,
                        endDate: quickCreate.repeatEndDate,
                        maxOccurrences: quickCreate.repeatMaxOccurrences,
                      }}
                      onPreset={(preset) => setQuickCreate((current) => current && ({
                        ...current,
                        repeatEnabled: preset !== "none",
                        repeatMode: preset === "none" ? current.repeatMode : preset,
                        weekdays: weekdayBit(current.date),
                        repeatInterval: "1",
                        repeatStartDate: undefined,
                        repeatEndDate: "",
                        repeatMaxOccurrences: "",
                      }))}
                      onConfirm={(draft) => setQuickCreate((current) => current && ({
                        ...current,
                        repeatEnabled: true,
                        repeatMode: "custom",
                        repeatCadence: draft.cadence,
                        repeatInterval: draft.interval,
                        weekdays: draft.cadence === "weekly" ? draft.weekdays : 0b111_1111,
                        repeatStartDate: draft.startDate,
                        repeatEndDate: draft.endDate,
                        repeatMaxOccurrences: draft.maxOccurrences,
                      }))}
                    />
                  </div>}
                </div>
                {quickCreate.insertIntoBlockId && <p className="my-2 text-xs text-ink-muted">
                  将插入现有计划并自动切分原时段；插入日程暂不支持重复。
                </p>}
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-expanded={quickCreate.showDetails} className="mt-1 px-1.5 text-ink-muted"
                  onClick={() =>
                    setQuickCreate((current) => current && ({
                      ...current,
                      markdownContent: current.showDetails
                        ? quickCreateMarkdownReaderRef.current?.() ?? current.markdownContent
                        : current.markdownContent,
                      showDetails: !current.showDetails,
                    }))
                  }
                >
                  {quickCreate.showDetails ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  {quickCreate.showDetails
                    ? "收起更多设置"
                    : "更多设置"}
                </Button>
                <MotionCollapse present={quickCreate.showDetails}>
                  <div className="mt-2">
                    <Suspense
                      fallback={
                        <div
                          className="min-h-[120px] rounded-xl bg-bg"
                          role="status"
                        >
                          加载编辑器…
                        </div>
                      }
                    >
                      <MarkdownEditor
                        compact
                        resetKey={`quick-create-${quickCreateEditorKeyRef.current}`}
                        value={quickCreate.markdownContent}
                        onRegisterMarkdownReader={registerQuickCreateMarkdownReader}
                        onChange={(markdownContent) =>
                          setQuickCreate((current) => current && ({ ...current, markdownContent }))
                        }
                        placeholder="用 Markdown 记录目标、清单或上下文…"
                      />
                    </Suspense>
                  </div>
                </MotionCollapse>
                <MotionCollapse present={quickCreate.showDetails}>
                  <div className="flex items-center gap-3 border-b border-line py-2">
                    <Tags aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-faint" />
                    <Input aria-label="日程标签" placeholder="添加标签，多个标签用逗号分隔" value={quickCreate.tags}
                      className="h-8 border-transparent bg-transparent shadow-none"
                      onChange={(event) => setQuickCreate({ ...quickCreate, tags: event.target.value })} />
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-sm">
                    <Flag aria-hidden="true" className="h-4 w-4 text-ink-faint" />
                    <Select compact ariaLabel="日程优先级" value={String(quickCreate.priority)} className="w-28 border-transparent bg-transparent shadow-none"
                      onValueChange={(value) => setQuickCreate({ ...quickCreate, priority: Number(value) })}
                      options={[
                        { value: "0", label: "无", tone: "neutral" },
                        { value: "1", label: "低", tone: "success" },
                        { value: "2", label: "中", tone: "warning" },
                        { value: "3", label: "高", tone: "danger" },
                      ]} />
                  </div>
                </MotionCollapse>
              </div>
              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
                {quickCreateError && <span role="alert" className="mr-auto max-h-16 overflow-y-auto text-xs text-danger">{quickCreateError}</span>}
                <Button type="button" variant="ghost" size="sm" disabled={createScheduledTask.isPending}
                  onClick={() => setQuickCreate(null)}>取消</Button>
                <Button type="submit" size="sm" className="tw-commit" disabled={createScheduledTask.isPending || draftLate}>
                  {createScheduledTask.isPending ? "创建中…" : "创建日程"}
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      )}

      <ConfirmDialog
        open={!!mergeTarget}
        onOpenChange={(open) => !open && setMergeTarget(null)}
        title="重新合并原计划？"
        description={
          mergeTarget
            ? `将把“${mergeTarget.taskTitle}”的原计划片段还原为一个完整时段。仅会合并片段，不会删除任务。`
            : ""
        }
        confirmLabel="确认合并"
        onConfirm={async () => {
          if (!mergeTarget?.splitGroupId) return;
          try {
            await mergeSplitGroup.mutateAsync(mergeTarget.splitGroupId);
            setInteractionError(null);
            onSelectBlock(null);
            setMergeTarget(null);
          } catch (err) {
            setInteractionError(errorMessage(err));
          }
        }}
      />
    </div>
  );
}



function errorMessage(error: unknown): string {
  const message = formatErrorMessage(error, "操作失败，请重试。");
  if (message === "请先恢复已完成任务。") {
    return "这项任务已完成。请先标记为未完成，再调整时间。";
  }
  return message;
}

function CarryoverItem({
  item,
  today,
  onSelect,
  onComplete,
}: {
  item: TimeBlock;
  today: string;
  onSelect: (trigger?: HTMLElement) => void;
  onComplete: () => void;
}) {
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: `carryover-${item.id}`,
    data: {
      zone: "carryover",
      blockId: item.id,
      taskId: item.taskId,
      taskTitle: item.taskTitle,
      durationMinutes: durationMinutes(item.startAt, item.endAt),
    },
  });
  const overdueDays = Math.max(
    1,
    Math.round(
      (Date.parse(`${today}T00:00:00`) -
        Date.parse(`${dateOfDateTime(item.startAt)}T00:00:00`)) /
        86_400_000,
    ),
  );

  return (
    <MotionItem
      ref={setNodeRef}
      data-carryover-item={item.id}
      role="button"
      tabIndex={0}
      aria-label={`查看遗留事项“${item.taskTitle}”`}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          onSelect(event.currentTarget);
        }
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || (event.target as HTMLElement).closest("button")) return;
        listeners?.onPointerDown?.(event);
      }}
      onClick={(event) => onSelect(event.currentTarget)}
      className={`group flex cursor-grab items-center gap-2 rounded-lg border border-line/70 bg-surface px-2 py-1.5 text-xs text-ink shadow-[0_1px_2px_var(--shadow-drop-04)] transition-[border-color,background-color,box-shadow,opacity] hover:border-line-strong hover:bg-surface-2 active:cursor-grabbing ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      <button
        type="button"
        data-carryover-complete={item.id}
        aria-label={`完成遗留事项“${item.taskTitle}”`}
        title="完成本次安排"
        onClick={(e) => {
          e.stopPropagation();
          onComplete();
        }}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ink-faint outline-none transition-[color,background-color,box-shadow] hover:bg-surface-2 hover:text-ink-muted focus-visible:shadow-[0_0_0_3px_var(--ring-accent-16)]"
      >
        <Circle className="h-4 w-4" strokeWidth={1.8} />
      </button>
      <span className="min-w-0 flex-1 truncate">{item.taskTitle}</span>
      <span
        data-carryover-overdue={item.id}
        className="shrink-0 rounded-full bg-danger/10 px-1.5 py-0.5 text-[10px] font-medium text-danger"
      >
        延期 {overdueDays} 天
      </span>
      <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-muted">
        {item.startAt.slice(11, 16)}–{item.endAt.slice(11, 16)}
      </span>
    </MotionItem>
  );
}
