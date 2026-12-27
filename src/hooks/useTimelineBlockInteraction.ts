import { useCallback, useEffect, useRef, useState } from "react";
import type { TimeBlock } from "../types";
import { dateTimeFromMinutes, dateOfDateTime, durationMinutes, minutesOfDateTime } from "../lib/time";
import { recordTimelineDiagnostic, timelinePointerSurface } from "../lib/timelineDiagnostics";
import {
  canStartPointerDrag,
  LAST_VALID_MINUTE,
  PX_PER_MINUTE,
  RESIZE_SNAP_MINUTES,
  SNAP_MINUTES,
} from "../lib/timeline";

export interface TimelineBlockDragState {
  kind: "move" | "resize";
  blockId: string;
  startMinutes: number;
  endMinutes: number;
  pointerStartY: number;
  originalStart: number;
  originalEnd: number;
  targetDate: string;
  hasMoved: boolean;
  snappedEdge?: "start" | "end";
}

const EDGE_SNAP_MINUTES = 5;

type MoveInput = { id: string; newStart: string; newEnd: string };
type ResizeInput = { id: string; newEnd: string };
type InsertInput = { targetBlockId: string; insertedBlockId: string; insertedStartAt: string; insertedEndAt: string };

function dateAtClientX(clientX: number): string | null {
  for (const column of document.querySelectorAll<HTMLElement>("[data-day-column]")) {
    const rect = column.getBoundingClientRect();
    if (clientX >= rect.left && clientX <= rect.right) return column.dataset.dayColumn ?? null;
  }
  return null;
}

function findInsertTarget(blocks: TimeBlock[], blockId: string, start: number, end: number, targetDate: string): TimeBlock | null {
  return blocks
    .filter((block) => {
      if (block.id === blockId || dateOfDateTime(block.startAt) !== targetDate) return false;
      const blockStart = minutesOfDateTime(block.startAt);
      const blockEnd = minutesOfDateTime(block.endAt);
      return start >= blockStart + SNAP_MINUTES && end <= blockEnd - SNAP_MINUTES;
    })
    .sort((left, right) => durationMinutes(left.startAt, left.endAt) - durationMinutes(right.startAt, right.endAt))[0] ?? null;
}

export function useTimelineBlockInteraction({
  pixelsPerMinute = PX_PER_MINUTE,
  blocks,
  visibleBlocks,
  moveTimeBlock,
  resizeTimeBlock,
  insertTimeBlock,
  onInteractionError,
  onCommitStart,
  onTapBlock,
}: {
  pixelsPerMinute?: number;
  blocks: TimeBlock[];
  visibleBlocks: TimeBlock[];
  moveTimeBlock: (input: MoveInput) => Promise<unknown>;
  resizeTimeBlock: (input: ResizeInput) => Promise<unknown>;
  insertTimeBlock: (input: InsertInput) => Promise<unknown>;
  onInteractionError: (error: unknown) => void;
  onCommitStart: () => void;
  onTapBlock?: (blockId: string, trigger: HTMLElement) => void;
}) {
  const [drag, setDrag] = useState<TimelineBlockDragState | null>(null);
  const [dragInsertTarget, setDragInsertTarget] = useState<string | null>(null);
  const activePointer = useRef<{
    id: number;
    captureTarget: HTMLElement;
    preview: TimelineBlockDragState;
    sawPressedMouse: boolean;
  } | null>(null);

  const cancelBlockInteraction = useCallback((reason: string) => {
    const pointer = activePointer.current;
    if (!pointer) return;
    recordTimelineDiagnostic("drag.cancel", { reason, pointerId: pointer.id });
    activePointer.current = null;
    if (pointer.captureTarget.hasPointerCapture(pointer.id)) {
      pointer.captureTarget.releasePointerCapture(pointer.id);
    }
    setDrag(null);
    setDragInsertTarget(null);
  }, []);

  useEffect(() => {
    function handleReleasedMouse(event: PointerEvent) {
      const pointer = activePointer.current;
      if (pointer?.id !== event.pointerId || event.pointerType !== "mouse") return;
      if (event.buttons & 1) {
        pointer.sawPressedMouse = true;
      } else if (pointer.sawPressedMouse) {
        cancelBlockInteraction("mouse-button-released");
      }
    }

    function handleLostPointerCapture(event: PointerEvent) {
      const pointer = activePointer.current;
      // A cross-date move hands capture from the card to the grid.
      if (pointer?.id === event.pointerId
        && (pointer.captureTarget === event.target || !pointer.captureTarget.isConnected)) {
        cancelBlockInteraction("lost-pointer-capture");
      }
    }

    // Recovery must also see events that no longer reach the captured element.
    window.addEventListener("pointermove", handleReleasedMouse, true);
    window.addEventListener("lostpointercapture", handleLostPointerCapture, true);
    return () => {
      window.removeEventListener("pointermove", handleReleasedMouse, true);
      window.removeEventListener("lostpointercapture", handleLostPointerCapture, true);
    };
  }, [cancelBlockInteraction]);

  function startBlockInteraction(e: React.PointerEvent, block: TimeBlock, kind: TimelineBlockDragState["kind"]) {
    if (!canStartPointerDrag(e.button, e.isPrimary)) return;
    if (activePointer.current || drag) {
      recordTimelineDiagnostic("drag.blocked", {
        kind,
        pointerId: e.pointerId,
        reason: activePointer.current ? "pointer-active" : "preview-active",
      });
      return;
    }
    e.preventDefault();
    const captureTarget = e.currentTarget as HTMLElement;
    captureTarget.setPointerCapture(e.pointerId);
    const preview: TimelineBlockDragState = {
      kind,
      blockId: block.id,
      startMinutes: minutesOfDateTime(block.startAt),
      endMinutes: minutesOfDateTime(block.endAt),
      pointerStartY: e.clientY,
      originalStart: minutesOfDateTime(block.startAt),
      originalEnd: minutesOfDateTime(block.endAt),
      targetDate: dateOfDateTime(block.startAt),
      hasMoved: false,
    };
    // AppKit can deliver a left-button press with an empty buttons mask.
    // Only treat a zero mask as release after observing the pressed bit.
    activePointer.current = { id: e.pointerId, captureTarget, preview, sawPressedMouse: (e.buttons & 1) !== 0 };
    recordTimelineDiagnostic("drag.start", { kind, pointerId: e.pointerId });
    setDrag(preview);
  }

  function handleMoveStart(e: React.PointerEvent, block: TimeBlock) {
    startBlockInteraction(e, block, "move");
  }

  function handleResizeStart(e: React.PointerEvent, block: TimeBlock) {
    startBlockInteraction(e, block, "resize");
  }

  function previewAtPointer(drag: TimelineBlockDragState, e: React.PointerEvent): {
    preview: TimelineBlockDragState;
    insertTargetId: string | null;
  } {
    // 指针位移按分钟计算，再尝试贴齐相邻时间块。
    const delta = Math.round((e.clientY - drag.pointerStartY) / pixelsPerMinute);

    if (drag.kind === "move") {
      const duration = drag.originalEnd - drag.originalStart;
      const start = Math.max(0, Math.min(LAST_VALID_MINUTE - duration, drag.originalStart + delta));
      const end = start + duration;
      const targetDate = dateAtClientX(e.clientX) ?? drag.targetDate;
      const hasMoved = drag.hasMoved || delta !== 0 || targetDate !== drag.targetDate;
      const insertTarget = findInsertTarget(blocks, drag.blockId, start, end, targetDate);
      const previousEdge = targetDate === drag.targetDate ? drag.snappedEdge : undefined;
      const previousStart = previousEdge ? drag.startMinutes : undefined;
      const candidates = hasMoved && !insertTarget
        ? visibleBlocks.flatMap((block) => {
          if (block.id === drag.blockId || dateOfDateTime(block.startAt) !== targetDate) return [];
          return [
            { edge: "start" as const, start: minutesOfDateTime(block.endAt) },
            { edge: "end" as const, start: minutesOfDateTime(block.startAt) - duration },
          ];
        }).filter((candidate) =>
          Math.abs(candidate.start - start) <= EDGE_SNAP_MINUTES
          && candidate.start >= 0 && candidate.start + duration <= LAST_VALID_MINUTE
        )
        : [];
      const isPrevious = (candidate: (typeof candidates)[number]) =>
        candidate.edge === previousEdge && candidate.start === previousStart;
      const snapped = candidates.sort((a, b) =>
        Math.abs(a.start - start) - Math.abs(b.start - start)
        || Number(isPrevious(b)) - Number(isPrevious(a))
        || Number(a.edge === "end") - Number(b.edge === "end")
        || a.start - b.start
      )[0];
      const previewStart = snapped?.start ?? start;
      return {
        preview: {
          ...drag,
          startMinutes: previewStart,
          endMinutes: previewStart + duration,
          targetDate,
          hasMoved,
          snappedEdge: snapped?.edge,
        },
        insertTargetId: insertTarget?.id ?? null,
      };
    }

    const resizeDelta =
      Math.sign(delta) *
      Math.round(Math.abs(delta) / RESIZE_SNAP_MINUTES) *
      RESIZE_SNAP_MINUTES;
    const end = Math.max(
      drag.originalStart + SNAP_MINUTES,
      Math.min(LAST_VALID_MINUTE, drag.originalEnd + resizeDelta),
    );
    return {
      preview: { ...drag, endMinutes: end, hasMoved: drag.hasMoved || end !== drag.originalEnd },
      insertTargetId: null,
    };
  }

  function handlePointerMove(e: React.PointerEvent) {
    const pointer = activePointer.current;
    if (!pointer || pointer.id !== e.pointerId) return;
    const { preview, insertTargetId } = previewAtPointer(pointer.preview, e);
    if (preview.targetDate !== pointer.preview.targetDate) {
      const grid = pointer.captureTarget.closest<HTMLElement>("[data-timeline-grid]");
      if (grid && pointer.captureTarget !== grid) {
        grid.setPointerCapture(pointer.id);
        pointer.captureTarget = grid;
        recordTimelineDiagnostic("drag.capture-transfer", { pointerId: pointer.id, target: timelinePointerSurface(grid) });
      }
    }
    pointer.preview = preview;
    setDrag(preview);
    setDragInsertTarget(insertTargetId);
  }

  async function handlePointerUp(e: React.PointerEvent) {
    const pointer = activePointer.current;
    if (!pointer || pointer.id !== e.pointerId) return;
    // A fast release can reach WebKit before another pointermove or React render.
    const { preview: drag, insertTargetId } = previewAtPointer(pointer.preview, e);
    if (!drag.hasMoved) {
      // The captured pointer can release without a native click (particularly
      // in WebKit when a tall card's child, rather than its root, was hit).
      // A stationary primary move gesture is an explicit selection, not a write.
      const trigger = pointer.captureTarget;
      cancelBlockInteraction("released-without-change");
      if (drag.kind === "move" && trigger.isConnected) onTapBlock?.(drag.blockId, trigger);
      return;
    }
    // Keep the preview while saving, but stop accepting pointer events immediately.
    activePointer.current = null;
    setDrag(drag);
    setDragInsertTarget(insertTargetId);
    onCommitStart();
    const newStart = dateTimeFromMinutes(drag.targetDate, drag.startMinutes);
    const newEnd = dateTimeFromMinutes(drag.targetDate, drag.endMinutes);
    const action = drag.kind === "move" && insertTargetId ? "insert" : drag.kind;
    recordTimelineDiagnostic("drag.save.start", { action, pointerId: e.pointerId });
    try {
      if (drag.kind === "move") {
        if (insertTargetId) {
          await insertTimeBlock({ targetBlockId: insertTargetId, insertedBlockId: drag.blockId, insertedStartAt: newStart, insertedEndAt: newEnd });
        } else {
          await moveTimeBlock({ id: drag.blockId, newStart, newEnd });
        }
      } else {
        await resizeTimeBlock({ id: drag.blockId, newEnd });
      }
      recordTimelineDiagnostic("drag.save.result", { action, pointerId: e.pointerId, ok: true });
    } catch (error) {
      recordTimelineDiagnostic("drag.save.result", { action, pointerId: e.pointerId, ok: false });
      console.error("drag commit failed", error);
      onInteractionError(error);
    } finally {
      setDrag(null);
      setDragInsertTarget(null);
    }
  }

  return {
    drag,
    dragInsertTarget,
    handleMoveStart,
    handleResizeStart,
    handlePointerMove,
    handlePointerUp,
    cancelBlockInteraction,
  };
}
