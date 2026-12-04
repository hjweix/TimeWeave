import type { DragEndEvent, DragMoveEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import type { RefObject } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Task } from "../types";
import { dateTimeFromMinutes } from "../lib/time";
import { DRAG_SNAP_MINUTES, LAST_VALID_MINUTE, PX_PER_MINUTE } from "../lib/timeline";

export type PendingDrop = {
  date: string;
  minutes: number;
  durationMinutes?: number;
};

function computeDrop(
  clientX: number,
  clientY: number,
  dates: string[],
  durationMinutes: number,
): { date: string; minutes: number } | null {
  const grid = document.querySelector<HTMLElement>("[data-timeline-grid]");
  if (!grid) return null;
  const gridRect = grid.getBoundingClientRect();
  const y = clientY - gridRect.top;
  const rawMinutes = Math.round(y / PX_PER_MINUTE / DRAG_SNAP_MINUTES) * DRAG_SNAP_MINUTES;
  if (rawMinutes < 0 || rawMinutes > LAST_VALID_MINUTE) return null;
  const minutes = Math.min(rawMinutes, LAST_VALID_MINUTE - durationMinutes);
  const columns = Array.from(document.querySelectorAll<HTMLElement>("[data-day-column]"));
  const targetIndex = columns.findIndex((column) => {
    const rect = column.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.right;
  });
  return targetIndex >= 0 && dates[targetIndex] ? { date: dates[targetIndex], minutes } : null;
}

export function useWorkspaceDragDrop({
  dates,
  tasks,
  pointerRef,
  createTimeBlock,
  moveTimeBlock,
  reorderInboxTasks,
  updateTaskPriority,
}: {
  dates: string[];
  tasks: Task[];
  pointerRef: RefObject<{ clientX: number; clientY: number } | null>;
  createTimeBlock: (input: { taskId: string; startAt: string; endAt: string }) => Promise<unknown>;
  moveTimeBlock: (input: { id: string; newStart: string; newEnd: string }) => Promise<unknown>;
  reorderInboxTasks: (taskIds: string[]) => Promise<unknown>;
  updateTaskPriority: (input: { taskId: string; priority: number }) => Promise<unknown>;
}) {
  const [pendingDrop, setPendingDrop] = useState<PendingDrop | null>(null);
  const [draggedTask, setDraggedTask] = useState<Task | null>(null);
  const workspaceDragRef = useRef<{ durationMinutes: number } | null>(null);

  function dropForPointer(durationMinutes: number): PendingDrop | null {
    const pointer = pointerRef.current;
    if (!pointer) return null;
    const drop = computeDrop(pointer.clientX, pointer.clientY, dates, durationMinutes);
    return drop ? { ...drop, durationMinutes } : null;
  }

  function handleDragStart(event: DragStartEvent) {
    const activator = event.activatorEvent as Partial<PointerEvent>;
    if (typeof activator.clientX === "number" && typeof activator.clientY === "number") {
      pointerRef.current = { clientX: activator.clientX, clientY: activator.clientY };
    }
    const data = event.active.data.current;
    const zone = data?.zone;
    workspaceDragRef.current = zone === "carryover"
      ? { durationMinutes: (data?.durationMinutes as number | undefined) ?? 60 }
      : zone === "inbox"
        ? { durationMinutes: 60 }
        : null;
    if (!data?.taskId || !data.taskTitle) return;
    setDraggedTask({ id: data.taskId as string, title: data.taskTitle as string } as Task);
  }

  function handleDragMove(event: DragMoveEvent) {
    const zone = event.active.data.current?.zone;
    const active = workspaceDragRef.current;
    if ((zone !== "inbox" && zone !== "carryover") || !active) {
      setPendingDrop(null);
      return;
    }
    setPendingDrop(dropForPointer(active.durationMinutes));
  }

  function handleDragOver(event: DragOverEvent) {
    if (event.active.data.current?.taskId && event.active.data.current?.taskTitle) {
      setDraggedTask({
        id: event.active.data.current.taskId as string,
        title: event.active.data.current.taskTitle as string,
      } as Task);
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    setDraggedTask(null);
    const zone = event.active.data.current?.zone as string | undefined;
    const taskId = event.active.data.current?.taskId as string | undefined;
    const targetZone = event.over?.data.current?.zone;
    if (zone === "carryover") {
      const blockId = event.active.data.current?.blockId as string | undefined;
      const duration = (event.active.data.current?.durationMinutes as number | undefined) ?? 60;
      const drop = targetZone === "timeline" ? dropForPointer(duration) ?? pendingDrop : null;
      if (!drop || !blockId) {
        workspaceDragRef.current = null;
        setPendingDrop(null);
        return;
      }
      const start = dateTimeFromMinutes(drop.date, drop.minutes);
      const end = dateTimeFromMinutes(drop.date, drop.minutes + duration);
      try {
        await moveTimeBlock({ id: blockId, newStart: start, newEnd: end });
      } catch (error) {
        console.error("move carryover block failed", error);
        toast.error("重新安排遗留事项失败", { description: error instanceof Error ? error.message : "请重试" });
      } finally {
        setPendingDrop(null);
      }
      return;
    }
    if (!taskId) {
      workspaceDragRef.current = null;
      setPendingDrop(null);
      return;
    }
    if (zone === "quadrant") {
      const priority = event.over?.data.current?.priority;
      const fromPriority = event.active.data.current?.priority;
      if (typeof priority === "number" && priority !== fromPriority) {
        try {
          await updateTaskPriority({ taskId, priority });
        } catch (error) {
          console.error("update task priority failed", error);
          toast.error("更新优先级失败", { description: error instanceof Error ? error.message : "请重试" });
        }
      }
      workspaceDragRef.current = null;
      setPendingDrop(null);
      return;
    }
    if (targetZone === "inbox") {
      const group = event.over?.data.current?.group as "active" | "completed" | undefined;
      const sortableTasks = group === "completed"
        ? tasks.filter((task) => task.status === "completed")
        : tasks.filter((task) => task.status !== "completed" && task.status !== "cancelled");
      const ids = sortableTasks.map((task) => `task-${task.id}`);
      const from = ids.indexOf(String(event.active.id));
      const to = ids.indexOf(String(event.over?.id));
      if (from >= 0 && to >= 0 && from !== to) {
        try {
          await reorderInboxTasks(arrayMove(ids, from, to).map((id) => id.replace(/^task-/, "")));
        } catch (error) {
          toast.error("调整 Inbox 排序失败", { description: error instanceof Error ? error.message : "请重试" });
        }
      }
      workspaceDragRef.current = null;
      setPendingDrop(null);
      return;
    }
    const drop = targetZone === "timeline" ? dropForPointer(60) ?? pendingDrop : null;
    if (!drop) {
      workspaceDragRef.current = null;
      setPendingDrop(null);
      return;
    }
    const start = dateTimeFromMinutes(drop.date, drop.minutes);
    const end = dateTimeFromMinutes(drop.date, drop.minutes + 60);
    try {
      await createTimeBlock({ taskId, startAt: start, endAt: end });
    } catch (error) {
      console.error("create block failed", error);
      toast.error("创建时间安排失败", { description: error instanceof Error ? error.message : "请重试" });
    } finally {
      workspaceDragRef.current = null;
      setPendingDrop(null);
    }
  }

  function handleDragCancel() {
    workspaceDragRef.current = null;
    setDraggedTask(null);
    setPendingDrop(null);
  }

  return { pendingDrop, draggedTask, handleDragStart, handleDragMove, handleDragOver, handleDragEnd, handleDragCancel };
}
