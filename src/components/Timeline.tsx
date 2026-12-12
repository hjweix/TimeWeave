import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import type {
  TimeBlock,
  TimeBlockKind,
  TimeBlockStatus,
} from "../types";
import {
  assignLanes,
  heightForBlock,
  HOUR_HEIGHT,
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
  formatDateHeading,
  formatMinutes,
  minutesOfDateTime,
  timeOfMinutes,
} from "../lib/time";
import { minutesFromClock } from "../lib/dateTime";
import { selectCarryover } from "../lib/carryover";
import { formatErrorMessage } from "../lib/errorMessage";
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
  DurationSelect,
  Input,
  Select,
  TimeInput,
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
  Repeat2,
  Tags,
  Plus,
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

const QUICK_CREATE_KIND_LABELS: Record<TimeBlockKind, string> = {
  focus: "专注",
  meeting: "会议",
  interruption: "中断",
  break: "休息",
  routine: "日常",
};

const QUICK_CREATE_REPEAT_LABELS: Record<
  QuickCreateState["repeatMode"],
  string
> = {
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  yearly: "每年",
  workdays: "工作日",
  custom: "自定义",
};

export function Timeline({
  dates,
  blocks,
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
  dates: string[];
  blocks: TimeBlock[];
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
  const { setNodeRef: setTimelineDropRef } = useDroppable({
    id: "timeline-grid-drop",
    data: { zone: "timeline" },
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  /** The date range the scroll anchor was last applied to. */
  const anchoredRangeRef = useRef<string | null>(null);
  const suppressTaskOpenRef = useRef(false);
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
  const quickCreateEditorKeyRef = useRef(0);
  const quickCreateMarkdownReaderRef = useRef<(() => string) | null>(null);
  const registerQuickCreateMarkdownReader = useCallback((reader: (() => string) | null) => {
    quickCreateMarkdownReaderRef.current = reader;
  }, []);
  const todayDate = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`;
  const carryover = selectCarryover(allBlocksQuery.data ?? [], todayDate);
  const topLevel = blocks.filter((block) => visibleBlockIds.has(block.id));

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
    isBlockDragActive: !!drag,
    isQuickCreateSuppressed: () => suppressQuickCreateRef.current,
    onOpenQuickCreate: ({ date, minutes, duration, insertIntoBlockId }) => {
      openQuickCreate(date, minutes, duration, insertIntoBlockId);
    },
    onInteractionError: setInteractionError,
    onCommitStart: suppressTaskOpen,
  });

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const rangeKey = dates.join("|");
    // The anchor is applied once per date range. React StrictMode runs
    // effects twice in development, and a second write would land after the
    // user (or a test) had already scrolled, silently resetting the position.
    if (anchoredRangeRef.current === rangeKey) return;
    anchoredRangeRef.current = rangeKey;
    const now = new Date();
    const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const anchorMinutes = dates.includes(localToday)
      ? Math.max(0, now.getHours() * 60 + now.getMinutes() - 60)
      : 8 * 60;
    // The frame is deliberately not cancelled on cleanup: React StrictMode
    // runs the effect twice and would cancel the very frame the second run
    // is meant to keep. A stale frame on an unmounted scroller is harmless.
    requestAnimationFrame(() => {
      scroller.scrollTop = anchorMinutes * PX_PER_MINUTE;
    });
  }, [dates.join("|")]);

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
        const nextDuration = duration ?? current.duration;
        return {
          ...current,
          date,
          minutes: Math.max(0, Math.min(minutes, LAST_VALID_MINUTE - nextDuration)),
          insertIntoBlockId,
          ...(duration === undefined ? {} : { duration }),
        };
      }
      const initialDuration = duration ?? preferences.data?.defaultDurationMinutes ?? 60;
      return {
        date,
        minutes: Math.max(0, Math.min(minutes, LAST_VALID_MINUTE - initialDuration)),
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
    const safeMinutes = Math.max(0, Math.min(LAST_VALID_MINUTE - 60, minutes));
    openQuickCreate(dates[0], safeMinutes);
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop =
          Math.max(0, safeMinutes - 60) * PX_PER_MINUTE;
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
    const startMinutes = Math.min(
      quickCreate.minutes,
      LAST_VALID_MINUTE - quickCreate.duration,
    );
    const scheduleDate = quickCreate.repeatEnabled && quickCreate.repeatMode === "custom"
      ? quickCreate.repeatStartDate ?? quickCreate.date
      : quickCreate.date;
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
  const nowIndicator = (
    <div
      role="img"
      aria-label={`当前时间，${timeOfMinutes(currentMinutes)}`}
      data-current-time-indicator
      className="pointer-events-none absolute inset-x-0 z-30"
      style={{ top: currentMinutes * PX_PER_MINUTE }}
    >
      <div className="h-px bg-danger/80" />
      <span aria-hidden="true" className="absolute left-0 top-0 -translate-y-1/2 rounded-sm bg-danger px-1 py-0.5 text-[10px] font-semibold leading-none text-surface tabular-nums">
        {timeOfMinutes(currentMinutes)}
      </span>
    </div>
  );
  return (
    <div className="relative flex h-full flex-1 flex-col overflow-hidden bg-surface">
      {dates.length>1 && <div data-timeline-header className="flex h-9 shrink-0 border-b border-line/70 bg-surface text-xs" style={{paddingLeft:TIME_LABEL_WIDTH}}>
        {dates.map((date, index) => (
          <div key={date} id={`timeline-date-${date}`} title={date} className={`@container min-w-0 flex-1 truncate py-2 text-center ${index ? "border-l border-line/60" : ""}`}>
            {date.slice(5)} <span className="hidden text-ink-muted @[64px]:inline">{new Date(date + "T12:00:00").toLocaleDateString("zh-CN", { weekday: "short" })}</span>
          </div>
        ))}
      </div>}

      <Presence>{interactionError&&<MotionError key="timeline-error"><div role="alert" className="border-b border-danger/20 bg-danger/5 px-4 py-2 text-xs text-danger">{interactionError}</div></MotionError>}</Presence>
      <Presence>
        {carryover.totalCount > 0 && (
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
                              onSelect={() => {
                                onSelectBlock(item.id);
                                onNavigateDate(dateOfDateTime(item.startAt));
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
          style={{ height: MINUTES_PER_DAY * PX_PER_MINUTE }}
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
            {HOURS.map((h) => (
              <div
                key={h}
                className="absolute right-2 -translate-y-1/2 text-xs tabular-nums text-ink-muted"
                style={{ top: h * HOUR_HEIGHT }}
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
                  return dateOfDateTime(b.startAt) === date;
                }),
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
                      style={{ top: h * HOUR_HEIGHT }}
                    />
                  ))}
                  {date === todayDate && nowIndicator}
                  {[...joinedMinutes].map((minute) => (
                    <div
                      key={minute}
                      data-timeline-join-guide
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-1 z-50 -translate-y-1/2 border-t border-accent"
                      style={{ top: minute * PX_PER_MINUTE }}
                    />
                  ))}

                  {dayTop.length === 0 && (
                    <div
                      data-timeline-empty-state
                      className="pointer-events-none absolute inset-x-0 top-24 flex flex-col items-center gap-1.5 text-center"
                    >
                      <span className="text-sm text-ink-faint">{filterActive && blocks.some((block) => dateOfDateTime(block.startAt) === date) ? "没有符合筛选条件的安排" : "这一天还没有安排"}</span>
                      <span className="text-xs text-ink-faint/70">
                        在空白处拖选一段时间，或从左侧收件箱把任务拖进来
                      </span>
                    </div>
                  )}

                  <Presence>
                    {dayTop.map((block) => {
                      const lane = lanes.get(block.id) ?? {
                        index: 0,
                        count: 1,
                      };
                      const w = `calc(${100 / lane.count}% - ${8 / lane.count}px)`;
                      const left = `calc(${(100 / lane.count) * lane.index}% + ${4 / lane.count}px)`;
                      const dragged = drag?.blockId === block.id;
                      const previewTop =
                        dragged && drag
                          ? drag.startMinutes * PX_PER_MINUTE
                          : topForTime(block.startAt);
                      const previewHeight =
                        dragged && drag
                          ? (drag.endMinutes - drag.startMinutes) *
                            PX_PER_MINUTE
                          : heightForBlock(block.startAt, block.endAt);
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
                          className="absolute z-10"
                          variants={overlayVariants}
                          layout={false}
                          initial={animateChanges ? "hidden" : false}
                          style={{
                            top: dragged
                              ? previewTop
                              : topForTime(block.startAt),
                            left,
                            width: w,
                            height: dragged
                              ? previewHeight
                              : heightForBlock(block.startAt, block.endAt),
                          }}
                        >
                          <BlockCard
                            block={displayBlock}
                            top={0}
                            height={
                              dragged
                                ? previewHeight
                                : heightForBlock(block.startAt, block.endAt)
                            }
                            width="100%"
                            onCopy={() => {
                              void copyBlockToTimeline(block);
                            }}
                            left={0}
                            selected={selectedBlockId === block.id}
                            dragging={dragged}
                            onPointerDown={(e) =>
                              isInsertModeTarget
                                ? handleInsertSelectionStart(e, block)
                                : handleMoveStart(e, block)
                            }
                            onResizePointerDown={(e) =>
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
                            onInsert={() => beginInsertMode(block)}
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
                          {isDragInsertTarget && (
                            <div className="pointer-events-none absolute inset-1 rounded-lg border-2 border-dashed border-accent bg-accent/10">
                              <span className="absolute left-2 top-2 rounded bg-accent-solid px-1.5 py-0.5 text-[10px] font-medium text-white">
                                松开后切分原安排
                              </span>
                            </div>
                          )}
                          {isInsertModeTarget && (
                            <div className="pointer-events-none absolute inset-0 z-30 rounded-lg border-2 border-dashed border-accent/70 bg-accent/5">
                              <span className="absolute left-2 top-2 rounded bg-accent-solid px-1.5 py-0.5 text-[10px] font-medium text-white">
                                拖选要插入的时段
                              </span>
                              {insertRange && (
                                <div
                                  className="absolute inset-x-1 rounded-md border border-accent bg-accent/20"
                                  style={{
                                    top:
                                      (insertRange.startMinutes -
                                        minutesOfDateTime(block.startAt)) *
                                      PX_PER_MINUTE,
                                    height:
                                      (insertRange.endMinutes -
                                        insertRange.startMinutes) *
                                      PX_PER_MINUTE,
                                  }}
                                >
                                  <span className="rounded bg-surface px-1 text-[10px] tabular-nums text-ink">
                                    {timeOfMinutes(insertRange.startMinutes)}–{timeOfMinutes(insertRange.endMinutes)}
                                  </span>
                                </div>
                              )}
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
                          top: selectedRange.startMinutes * PX_PER_MINUTE,
                          height:
                            (selectedRange.endMinutes -
                              selectedRange.startMinutes) *
                            PX_PER_MINUTE,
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
                        top: pendingDrop.minutes * PX_PER_MINUTE,
                        height:
                          (pendingDrop.durationMinutes ?? 60) * PX_PER_MINUTE,
                      }}
                    >
                      <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-ink">
                        {timeOfMinutes(pendingDrop.minutes)}–{timeOfMinutes(pendingDrop.minutes + (pendingDrop.durationMinutes ?? 60))}
                      </span>
                    </div>
                  )}
                  {quickCreate?.date === date && (
                    <Popover
                      open
                      onOpenChange={(open) => {
                        if (!open) {
                          setQuickCreate(null);
                          setQuickCreateError(null);
                        }
                      }}
                    >
                      <PopoverAnchor asChild>
                        <div
                          className="pointer-events-none absolute left-3 h-px w-px"
                          style={{ top: quickCreate.minutes * PX_PER_MINUTE }}
                        />
                      </PopoverAnchor>
                      <PopoverContent
                        side="right"
                        align="start"
                        className="w-[440px] p-4"
                        onFocusOutside={(event) => {
                          if (document.querySelector("[data-repeat-dialog], [data-project-combobox]")) event.preventDefault();
                        }}
                        onEscapeKeyDown={(event) => {
                          if (quickCreate.title.trim() || (quickCreateMarkdownReaderRef.current?.() ?? quickCreate.markdownContent).trim()) event.preventDefault();
                        }}
                        onPointerDownOutside={(event) => {
                          const target = event.target as Element | null;
                          if (!target) return;
                          if (
                            target.closest("[data-radix-select-content]") ||
                            target.closest("[data-picker-panel]") ||
                            target.closest("[data-project-combobox]")
                          ) {
                            event.preventDefault();
                            return;
                          }
                          if (quickCreate.title.trim() || (quickCreateMarkdownReaderRef.current?.() ?? quickCreate.markdownContent).trim()) event.preventDefault();
                        }}
                      >
                        <form
                          onSubmit={submitQuickCreate}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="mb-3 flex items-start justify-between gap-4">
                            <div>
                              <div className="text-sm font-semibold text-ink">
                                新建日程
                              </div>
                              <div className="mt-0.5 text-[11px] tabular-nums text-ink-faint">
                                {formatDateHeading(quickCreate.date)}
                              </div>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => setQuickCreate(null)}
                            >
                              取消
                            </Button>
                          </div>
                          <Input
                            autoFocus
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
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="mt-1 px-1.5 text-ink-faint"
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
                          <div className="mt-2 flex items-center gap-2 border-y border-line py-2">
                            <DurationSelect
                              compact
                              ariaLabel="持续时间"
                              className="shrink-0"
                              value={quickCreate.duration}
                              onChange={(duration) => {
                                if (duration === null) return;
                                if (duration > LAST_VALID_MINUTE) {
                                  setQuickCreateError("持续时间需在当天时间范围内。");
                                  return;
                                }
                                setQuickCreateError(null);
                                setQuickCreate({
                                  ...quickCreate,
                                  duration,
                                  minutes: Math.min(quickCreate.minutes, LAST_VALID_MINUTE - duration),
                                });
                              }}
                            />
                            <TimeInput aria-label="开始时间"
                              className="shrink-0 [&_button[data-picker-trigger]]:h-8 [&_button[data-picker-trigger]]:w-auto [&_button[data-picker-trigger]]:justify-start [&_button[data-picker-trigger]]:border-transparent [&_button[data-picker-trigger]]:bg-transparent [&_button[data-picker-trigger]]:shadow-none [&_button[data-picker-trigger]]:hover:bg-surface-2"
                              value={timeOfMinutes(quickCreate.minutes)}
                              onValueChange={(value) => {
                                const minutes = minutesFromClock(value);
                                setQuickCreate({ ...quickCreate, minutes: Math.min(minutes, LAST_VALID_MINUTE - quickCreate.duration) });
                              }} />
                            <span className="shrink-0 text-ink-faint">–</span>
                            <TimeInput aria-label="结束时间"
                              className="shrink-0 [&_button[data-picker-trigger]]:h-8 [&_button[data-picker-trigger]]:w-auto [&_button[data-picker-trigger]]:justify-start [&_button[data-picker-trigger]]:border-transparent [&_button[data-picker-trigger]]:bg-transparent [&_button[data-picker-trigger]]:shadow-none [&_button[data-picker-trigger]]:hover:bg-surface-2"
                              value={timeOfMinutes(quickCreate.minutes + quickCreate.duration)}
                              onValueChange={(value) => {
                                const duration = minutesFromClock(value) - quickCreate.minutes;
                                if (duration < SNAP_MINUTES) {
                                  setQuickCreateError("结束时间需晚于开始时间至少 5 分钟。"); return;
                                }
                                setQuickCreateError(null);
                                setQuickCreate({ ...quickCreate, duration });
                              }} />
                          </div>
                          {!quickCreate.showDetails && !quickCreate.insertIntoBlockId && (
                            <div role="group" aria-label="常用时长" className="mt-2 flex flex-wrap gap-1.5">
                              {[15, 30, 60, 90].map((duration) => (
                                <Button
                                  key={duration}
                                  type="button"
                                  size="xs"
                                  variant={quickCreate.duration === duration ? "secondary" : "outline"}
                                  aria-pressed={quickCreate.duration === duration}
                                  onClick={() => {
                                    setQuickCreateError(null);
                                    setQuickCreate({
                                      ...quickCreate,
                                      duration,
                                      minutes: Math.min(quickCreate.minutes, LAST_VALID_MINUTE - duration),
                                    });
                                  }}
                                >
                                  {duration} 分钟
                                </Button>
                              ))}
                            </div>
                          )}
                          <div className="mt-2 flex min-h-8 items-center gap-3 border-b border-line pb-2 text-sm">
                            <span className="shrink-0 text-xs text-ink-muted">项目</span>
                            <ProjectCombobox
                              compact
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
                          </div>
                          {quickCreate.showDetails ? null : (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent-strong">
                                {QUICK_CREATE_KIND_LABELS[quickCreate.kind]}
                              </span>
                              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-ink-muted">
                                {quickCreate.repeatEnabled
                                  ? QUICK_CREATE_REPEAT_LABELS[quickCreate.repeatMode]
                                  : "不重复"}
                              </span>
                            </div>
                          )}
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
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            <Select
                              compact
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
                          </div>
                          </MotionCollapse>
                          {quickCreate.insertIntoBlockId ? (
                            <div className="mt-3 rounded-lg bg-accent/8 px-2.5 py-2 text-xs text-accent">
                              将插入现有计划并自动切分原时段；插入日程暂不支持重复。
                            </div>
                          ) : (
                            quickCreate.showDetails ? (
                            <div className="mt-2 flex items-center gap-3 text-sm">
                              <Repeat2 aria-hidden="true" className="h-4 w-4 text-ink-faint" />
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
                            </div>
                            ) : null
                          )}
                          <div className="mt-3 flex min-h-8 items-center justify-between gap-3 border-t border-line pt-3">
                            <span className="mr-auto text-xs text-danger">
                              {quickCreateError}
                            </span>
                            <Button
                              type="submit"
                              size="sm"
                              disabled={createScheduledTask.isPending}
                            >
                              <Plus className="h-4 w-4" />
                              {createScheduledTask.isPending
                                ? "创建中…"
                                : "创建日程"}
                            </Button>
                          </div>
                        </form>
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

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
  onSelect: () => void;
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
          onSelect();
        }
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || (event.target as HTMLElement).closest("button")) return;
        listeners?.onPointerDown?.(event);
      }}
      onClick={onSelect}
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
