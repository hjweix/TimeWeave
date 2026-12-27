import { useEffect, useRef, useState } from "react";
import { useDraggable } from "@dnd-kit/core";
import { ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import type { Task } from "../types";
import { formatDateHeading } from "../lib/time";
import { Button } from "./ui/Button";
import { TimeInput } from "./ui/FormControls";

export function PlannedTasksPanel({ date, tasks, inboxCandidates = [], adding = false, onAdd, loading, error, onRetry, onRemove, onSchedule, drawer = false, onTrialTask, onSelectTask }: {
  drawer?: boolean;
  date: string;
  tasks: Task[];
  inboxCandidates?: Task[];
  adding?: boolean;
  onAdd?: (taskId: string) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onRemove: (taskId: string) => void;
  onSchedule: (taskId: string, time: string) => void;
  onTrialTask?: (taskId: string) => void;
  onSelectTask?: (taskId: string) => void;
}) {
  const [open, setOpen] = useState(drawer);
  const [selectingDate, setSelectingDate] = useState<string | null>(null);
  const selecting = selectingDate === date;
  const previousCount = useRef(tasks.length);
  const loaded = useRef(false);
  useEffect(() => {
    if (loading || error) return;
    if (loaded.current && tasks.length > previousCount.current) setOpen(true);
    previousCount.current = tasks.length;
    loaded.current = true;
  }, [tasks.length, loading, error]);
  return <section aria-label="待安排任务" className="px-4 py-2">
    {drawer ? <p className="py-3 text-xs text-ink-muted">{formatDateHeading(date)} · {tasks.length} 项待安排</p> : <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-10 w-full items-center gap-2 rounded text-left text-xs font-medium text-ink outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent">
      {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      待安排 <span className="tabular-nums text-ink-muted">{loading ? "…" : tasks.length}</span><span title={date} className="ml-auto font-normal tabular-nums text-ink-faint">{date.slice(5)}</span>
    </button>}
    {error ? <div role="alert" className="pb-2 text-xs text-danger">待安排加载失败 <Button size="xs" variant="ghost" onClick={onRetry}>重试</Button></div> : open && (loading ? <p role="status" className="pb-3 text-xs text-ink-muted">正在加载待安排…</p> : tasks.length === 0 ? <p className="pb-3 text-xs text-ink-muted">这一天还没有待安排任务。</p> : <div className={drawer ? "space-y-2 pb-3" : "max-h-44 space-y-1 overflow-y-auto pb-3"}>{tasks.map((task) => <PlannedRow key={task.id} task={task} onRemove={onRemove} onSchedule={onSchedule} onTrialTask={onTrialTask} onSelectTask={onSelectTask} />)}</div>)}
    {open && !loading && !error && onAdd && (
      <>
        <Button size="xs" variant="outline" aria-expanded={selecting} onClick={() => setSelectingDate(selecting ? null : date)}>
          从收件箱选择
        </Button>
        {selecting && (inboxCandidates.length ? (
          <ul aria-label="可加入待安排的任务" className="mt-2 max-h-44 space-y-1 overflow-y-auto">
            {inboxCandidates.map((task) => (
              <li key={task.id}>
                <Button size="xs" variant="ghost" className="w-full justify-start" disabled={adding} onClick={() => onAdd(task.id)}>
                  <span className="truncate">{task.title}</span>
                </Button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-xs text-ink-muted">收件箱没有可加入的任务。</p>)}
      </>
    )}
  </section>;
}

function PlannedRow({ task, onRemove, onSchedule, onTrialTask, onSelectTask }: { task: Task; onRemove: (id: string) => void; onSchedule: (id: string, time: string) => void; onTrialTask?: (id: string) => void; onSelectTask?: (id: string) => void }) {
  const [time, setTime] = useState("09:00");
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `planned-${task.id}`, data: { zone: "inbox", taskId: task.id, taskTitle: task.title } });
  return <div ref={setNodeRef} {...listeners} className={`rounded-lg bg-bg px-2 py-2 text-xs ${isDragging ? "opacity-40" : ""}`}>
    <div className="flex items-center gap-1">{onSelectTask ? <button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:underline focus-visible:outline-accent" title={task.title} aria-label={`打开待安排任务“${task.title}”`} onPointerDown={event => event.stopPropagation()} onClick={() => onSelectTask(task.id)}>{task.title}</button> : <span className="min-w-0 flex-1 truncate" title={task.title}>{task.title}</span>}{onTrialTask && task.unscheduled && task.status === "pending" && <Button size="iconSm" variant="ghost" aria-label={`试排待安排任务“${task.title}”`} title="试排" onPointerDown={event => event.stopPropagation()} onClick={() => onTrialTask(task.id)}><ArrowRight className="size-4 text-break-block-ink" /></Button>}<Button size="xs" variant="ghost" onPointerDown={(event) => event.stopPropagation()} onClick={() => onRemove(task.id)}>移出</Button></div>
    <div className="flex items-center gap-2"><TimeInput aria-label={`安排“${task.title}”的开始时间`} value={time} onValueChange={setTime} className="min-w-0 flex-1" onPointerDown={(event) => event.stopPropagation()} />
    <Button size="xs" variant="outline" onPointerDown={(event) => event.stopPropagation()} onClick={() => onSchedule(task.id, time)}>安排</Button></div>
  </div>;
}
