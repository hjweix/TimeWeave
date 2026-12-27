import type { DragEndEvent, DragMoveEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import type { RefObject } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Task } from "../types";
import { dateTimeFromMinutes, formatDateHeading, timeOfMinutes } from "../lib/time";
import { DRAG_SNAP_MINUTES, LAST_VALID_MINUTE, PX_PER_MINUTE } from "../lib/timeline";

export type PendingDrop = {
  date: string;
  minutes: number;
  durationMinutes?: number;
};

function describeDrop(drop: PendingDrop, duration: number) {
  return `${formatDateHeading(drop.date)}，${timeOfMinutes(drop.minutes)} 至 ${timeOfMinutes(drop.minutes + duration)}`;
}

function computeDrop(
  clientX: number,
  clientY: number,
  dates: string[],
  durationMinutes: number,
  pixelsPerMinute: number,
): { date: string; minutes: number } | null {
  const grid = document.querySelector<HTMLElement>("[data-timeline-grid]");
  if (!grid) return null;
  if (!grid.contains(document.elementFromPoint(clientX, clientY))) return null;
  const viewport = grid.closest("[data-timeline-scroll]")?.getBoundingClientRect();
  if (viewport && (clientY < viewport.top || clientY >= viewport.bottom || clientX < viewport.left || clientX >= viewport.right)) return null;
  const gridRect = grid.getBoundingClientRect();
  const y = clientY - gridRect.top;
  const rawMinutes = Math.round(y / pixelsPerMinute / DRAG_SNAP_MINUTES) * DRAG_SNAP_MINUTES;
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
  pixelsPerMinute = PX_PER_MINUTE,
  dates,
  tasks,
  pointerRef,
  createTimeBlock,
  moveTimeBlock,
  reorderInboxTasks,
  updateTaskPriority,
}: {
  pixelsPerMinute?: number;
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
  const [dragAnnouncement, setDragAnnouncement] = useState("");
  const workspaceDragRef = useRef<{ durationMinutes: number; pixelsPerMinute: number } | null>(null);

  function dropForPointer(durationMinutes: number): PendingDrop | null {
    if (workspaceDragRef.current?.pixelsPerMinute !== pixelsPerMinute) return null;
    const pointer = pointerRef.current;
    if (!pointer) return null;
    const drop = computeDrop(pointer.clientX, pointer.clientY, dates, durationMinutes, pixelsPerMinute);
    return drop ? { ...drop, durationMinutes } : null;
  }

  function handleDragStart(event: DragStartEvent) {
    setDragAnnouncement("");
    const data = event.active.data.current;
    const zone = data?.zone;
    workspaceDragRef.current = zone === "carryover"
      ? { durationMinutes: (data?.durationMinutes as number | undefined) ?? 60, pixelsPerMinute }
      : zone === "inbox"
        ? { durationMinutes: 60, pixelsPerMinute }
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
    const title = event.active.data.current?.taskTitle as string | undefined;
    // A fast release can precede the next dnd-kit collision update.
    const active = workspaceDragRef.current;
    const timelineDrop = active ? dropForPointer(active.durationMinutes) : null;
    if (zone === "carryover") {
      const blockId = event.active.data.current?.blockId as string | undefined;
      const duration = (event.active.data.current?.durationMinutes as number | undefined) ?? 60;
      const drop = timelineDrop;
      if (!drop || !blockId) {
        setDragAnnouncement("未重新安排遗留事项。");
        workspaceDragRef.current = null;
        setPendingDrop(null);
        return;
      }
      const start = dateTimeFromMinutes(drop.date, drop.minutes);
      const end = dateTimeFromMinutes(drop.date, drop.minutes + duration);
      try {
        await moveTimeBlock({ id: blockId, newStart: start, newEnd: end });
        setDragAnnouncement(`已重新安排${title ? `「${title}」` : "遗留事项"}，${describeDrop(drop, duration)}。`);
      } catch (error) {
        console.error("move carryover block failed", error);
        toast.error("重新安排遗留事项失败", { description: error instanceof Error ? error.message : "请重试" });
      } finally {
        workspaceDragRef.current = null;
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
          setDragAnnouncement("任务优先级已更新。");
        } catch (error) {
          console.error("update task priority failed", error);
          toast.error("更新优先级失败", { description: error instanceof Error ? error.message : "请重试" });
        }
      } else {
        setDragAnnouncement("任务优先级未变更。");
      }
      workspaceDragRef.current = null;
      setPendingDrop(null);
      return;
    }
    if (targetZone === "inbox" && !timelineDrop) {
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
          setDragAnnouncement("收件箱任务顺序已更新。");
        } catch (error) {
          toast.error("调整 Inbox 排序失败", { description: error instanceof Error ? error.message : "请重试" });
        }
      } else {
        setDragAnnouncement("收件箱任务顺序未变更。");
      }
      workspaceDragRef.current = null;
      setPendingDrop(null);
      return;
    }
    const drop = timelineDrop;
    if (!drop) {
      setDragAnnouncement("未创建日程。");
      workspaceDragRef.current = null;
      setPendingDrop(null);
      return;
    }
    const start = dateTimeFromMinutes(drop.date, drop.minutes);
    const end = dateTimeFromMinutes(drop.date, drop.minutes + 60);
    try {
      await createTimeBlock({ taskId, startAt: start, endAt: end });
      setDragAnnouncement(`已安排${title ? `「${title}」` : "任务"}，${describeDrop(drop, 60)}。`);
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

  return { pendingDrop, draggedTask, dragAnnouncement, handleDragStart, handleDragMove, handleDragOver, handleDragEnd, handleDragCancel };
}
