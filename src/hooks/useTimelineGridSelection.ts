import { useRef, useState } from "react";
import type { TimeBlock } from "../types";
import {
  canStartPointerDrag,
  DRAG_SNAP_MINUTES,
  hasExceededEmptyGridDragThreshold,
  minutesFromY,
  PX_PER_MINUTE,
  selectionRangeFromMinutes,
  SNAP_MINUTES,
} from "../lib/timeline";
import { dateOfDateTime, minutesOfDateTime } from "../lib/time";

export interface EmptyGridSelectionState {
  date: string;
  pointerStartY: number;
  anchorMinutes: number;
  currentMinutes: number;
  hasMoved: boolean;
}

export interface InsertSelectionState {
  targetBlockId: string;
  pointerStartY: number;
  anchorMinutes: number;
  currentMinutes: number;
  hasMoved: boolean;
}

type QuickCreateRequest = {
  date: string;
  minutes: number;
  duration?: number;
  insertIntoBlockId: string | null;
};

function blockMinutesAtPointer(e: React.PointerEvent, block: TimeBlock, pixelsPerMinute: number): number {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const start = minutesOfDateTime(block.startAt);
  const end = minutesOfDateTime(block.endAt);
  const minutes = start + Math.round((e.clientY - rect.top) / pixelsPerMinute / DRAG_SNAP_MINUTES) * DRAG_SNAP_MINUTES;
  return Math.max(start, Math.min(end, minutes));
}

export function useTimelineGridSelection({
  pixelsPerMinute = PX_PER_MINUTE,
  isBlockDragActive,
  isQuickCreateSuppressed,
  onOpenQuickCreate,
  onInteractionError,
  onCommitStart,
}: {
  pixelsPerMinute?: number;
  isBlockDragActive: boolean;
  isQuickCreateSuppressed: () => boolean;
  onOpenQuickCreate: (request: QuickCreateRequest) => void;
  onInteractionError: (message: string) => void;
  onCommitStart: () => void;
}) {
  const [emptyGridSelection, setEmptyGridSelection] = useState<EmptyGridSelectionState | null>(null);
  const [insertModeTarget, setInsertModeTarget] = useState<string | null>(null);
  const [insertSelection, setInsertSelection] = useState<InsertSelectionState | null>(null);
  const emptyGridSelectionRef = useRef<EmptyGridSelectionState | null>(null);
  const insertSelectionRef = useRef<InsertSelectionState | null>(null);

  function updateEmptyGridSelection(selection: EmptyGridSelectionState | null) {
    emptyGridSelectionRef.current = selection;
    setEmptyGridSelection(selection);
  }

  function updateInsertSelection(selection: InsertSelectionState | null) {
    insertSelectionRef.current = selection;
    setInsertSelection(selection);
  }

  function handleEmptyGridPointerDown(e: React.PointerEvent<HTMLDivElement>, date: string) {
    if (!canStartPointerDrag(e.button, e.isPrimary) || isBlockDragActive || insertModeTarget || isQuickCreateSuppressed()) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-block]") || target.closest("[data-block-card]")) return;
    const column = e.currentTarget;
    const rect = column.getBoundingClientRect();
    column.setPointerCapture?.(e.pointerId);
    const anchorMinutes = minutesFromY(e.clientY, rect.top, pixelsPerMinute);
    updateEmptyGridSelection({ date, pointerStartY: e.clientY, anchorMinutes, currentMinutes: anchorMinutes, hasMoved: false });
  }

  function handleEmptyGridPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const selection = emptyGridSelectionRef.current;
    if (!selection) return;
    if (hasExceededEmptyGridDragThreshold(selection.pointerStartY, e.clientY)) e.preventDefault();
    // The day column holds pointer capture, so a selection cannot cross into another date.
    const currentMinutes = minutesFromY(e.clientY, e.currentTarget.getBoundingClientRect().top, pixelsPerMinute);
    const hasMoved = selection.hasMoved || hasExceededEmptyGridDragThreshold(selection.pointerStartY, e.clientY);
    if (currentMinutes === selection.currentMinutes && hasMoved === selection.hasMoved) return;
    updateEmptyGridSelection({ ...selection, currentMinutes, hasMoved });
  }

  function handleEmptyGridPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const selection = emptyGridSelectionRef.current;
    if (!selection) return;
    const currentMinutes = minutesFromY(e.clientY, e.currentTarget.getBoundingClientRect().top, pixelsPerMinute);
    const moved = hasExceededEmptyGridDragThreshold(selection.pointerStartY, e.clientY);
    const range = moved ? selectionRangeFromMinutes(selection.anchorMinutes, currentMinutes) : null;
    updateEmptyGridSelection(null);
    if (!range) {
      if (!moved) onOpenQuickCreate({ date: selection.date, minutes: selection.anchorMinutes, insertIntoBlockId: null });
      return;
    }
    onOpenQuickCreate({
      date: selection.date,
      minutes: range.startMinutes,
      duration: range.endMinutes - range.startMinutes,
      insertIntoBlockId: null,
    });
  }

  function beginInsertMode(block: TimeBlock) {
    setInsertModeTarget(block.id);
    updateInsertSelection(null);
  }

  function handleInsertSelectionStart(e: React.PointerEvent, block: TimeBlock) {
    if (!canStartPointerDrag(e.button, e.isPrimary) || insertModeTarget !== block.id) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const anchorMinutes = blockMinutesAtPointer(e, block, pixelsPerMinute);
    updateInsertSelection({ targetBlockId: block.id, pointerStartY: e.clientY, anchorMinutes, currentMinutes: anchorMinutes, hasMoved: false });
  }

  function handleInsertSelectionMove(e: React.PointerEvent, block: TimeBlock) {
    const selection = insertSelectionRef.current;
    if (!selection || selection.targetBlockId !== block.id) return;
    const currentMinutes = blockMinutesAtPointer(e, block, pixelsPerMinute);
    const hasMoved = selection.hasMoved || hasExceededEmptyGridDragThreshold(selection.pointerStartY, e.clientY);
    updateInsertSelection({ ...selection, currentMinutes, hasMoved });
  }

  function handleInsertSelectionUp(e: React.PointerEvent, block: TimeBlock) {
    const selection = insertSelectionRef.current;
    if (!selection || selection.targetBlockId !== block.id) return;
    const start = minutesOfDateTime(block.startAt);
    const end = minutesOfDateTime(block.endAt);
    const currentMinutes = blockMinutesAtPointer(e, block, pixelsPerMinute);
    const range = hasExceededEmptyGridDragThreshold(selection.pointerStartY, e.clientY)
      ? selectionRangeFromMinutes(selection.anchorMinutes, currentMinutes)
      : null;
    updateInsertSelection(null);
    if (!range || range.startMinutes < start + SNAP_MINUTES || range.endMinutes > end - SNAP_MINUTES) {
      onInteractionError("请在原计划内拖选时段，并在前后各保留至少 5 分钟");
      return;
    }
    onCommitStart();
    setInsertModeTarget(null);
    onOpenQuickCreate({
      date: dateOfDateTime(block.startAt),
      minutes: range.startMinutes,
      duration: range.endMinutes - range.startMinutes,
      insertIntoBlockId: block.id,
    });
  }

  function cancelEmptyGridSelection() {
    updateEmptyGridSelection(null);
  }

  function cancelInsertMode() {
    setInsertModeTarget(null);
    updateInsertSelection(null);
  }

  function cancelGridSelection() {
    cancelEmptyGridSelection();
    cancelInsertMode();
  }

  return {
    emptyGridSelection,
    insertModeTarget,
    insertSelection,
    beginInsertMode,
    handleEmptyGridPointerDown,
    handleEmptyGridPointerMove,
    handleEmptyGridPointerUp,
    handleInsertSelectionStart,
    handleInsertSelectionMove,
    handleInsertSelectionUp,
    cancelEmptyGridSelection,
    cancelInsertMode,
    cancelGridSelection,
  };
}
