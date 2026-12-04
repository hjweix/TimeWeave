import { useEffect, useMemo, useRef, useState } from "react";
import { useDndContext, useDraggable, useDroppable } from "@dnd-kit/core";
import { Plus, X, Circle, Check, Layers2 } from "lucide-react";
import type { Task, TaskStatus } from "../types";
import { useCreateTask, useSetTaskCompleted } from "../hooks/useData";
import { quadrantForPriority, TASK_QUADRANTS } from "../lib/taskQuadrants";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { reportMutationError } from "../lib/mutationError";

const STATUS_LABELS: Record<TaskStatus,string>={pending:"未完成",completed:"已完成",cancelled:"已取消"};

/**
 * One quadrant panel.
 *
 * The panel is a dnd-kit drop target so a card can be dropped into it to
 * change the task priority. It lives in its own component because a
 * droppable hook cannot be called from inside a loop.
 */
function QuadrantPanel({ priority, title, color, marker, group, isAdding, error, titleValue, onTitleChange,
  inputRef, onToggleAdd, onSubmitAdd, onOpenTask, onCompleteTask }: {
  priority: number;
  title: string;
  color: string;
  marker: string;
  group: Task[];
  isAdding: boolean;
  error: string | null;
  titleValue: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onTitleChange: (value: string) => void;
  onToggleAdd: () => void;
  onSubmitAdd: (event: React.FormEvent<HTMLFormElement>) => void;
  onOpenTask: (taskId: string) => void;
  onCompleteTask: (task: Task) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `quadrant-${priority}`,
    data: { zone: "quadrant", priority },
  });
  const { active } = useDndContext();
  const draggedPriority = active?.data.current?.priority;
  // Only the target quadrant highlights; the quadrant the card comes from
  // stays plain so the drop target is unambiguous.
  const highlights = isOver && draggedPriority !== undefined && draggedPriority !== priority;
  return (
    <section aria-labelledby={`quadrant-title-${priority}`}
      ref={setNodeRef}
      data-quadrant-priority={priority}
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-surface shadow-sm ${highlights ? "border-accent ring-2 ring-inset ring-accent/30" : "border-line"}`}>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h2 id={`quadrant-title-${priority}`} className={`border-l-[3px] pl-3 text-sm font-semibold ${color} ${marker}`}>
          {title}
          <span className="ml-2 font-normal text-ink-faint">{group.length}</span>
        </h2>
        <Button type="button" variant="ghost" size="iconSm" aria-label={`在${title}中添加任务`}
          title={`添加到${title}`} onClick={onToggleAdd}>
          {isAdding ? <X className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
        </Button>
      </header>
      <div className="min-h-0 min-w-0 flex-1 space-y-2 overflow-x-hidden overflow-y-auto p-3">
        {isAdding && (
          <form className="flex items-center gap-2" onSubmit={onSubmitAdd}>
            <Input ref={inputRef} className="min-w-0" value={titleValue} onChange={(event) => onTitleChange(event.target.value)}
              aria-label={`新任务标题：${title}`} placeholder="输入任务名称" maxLength={500} />
            <Button type="submit" size="sm" disabled={!titleValue.trim()}>添加</Button>
          </form>
        )}
        {error && isAdding && <p role="alert" className="text-xs text-danger">{error}</p>}
        {group.length === 0 && !isAdding ? (
          <div className="flex h-full min-h-28 items-center justify-center text-xs text-ink-faint">暂无任务</div>
        ) : group.map((task) => (
          <QuadrantTaskCard
            key={task.id}
            task={task}
            onOpen={() => onOpenTask(task.id)}
            onComplete={() => onCompleteTask(task)}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * A task card inside a quadrant.
 *
 * The card is draggable through the shared dnd-kit context rather than the
 * native HTML5 drag-and-drop API: the HTML5 drag was observed to do nothing
 * in the packaged macOS app, while the pointer-driven dragging that the rest
 * of the app already uses (Inbox -> Timeline, Timeline block move) works
 * there. Keeping one drag mechanism means one set of gestures and one
 * `onDragEnd` path for every drop target.
 */
function QuadrantTaskCard({ task, onOpen, onComplete }: {
  task: Task;
  onOpen: () => void;
  onComplete: () => void;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: `quadrant-task-${task.id}`,
    data: { zone: "quadrant", taskId: task.id, taskTitle: task.title, priority: task.priority },
  });
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef(false);
  const hasFragments = (task.todayFragmentCount ?? 0) > 1;
  const isRecurringBlocked = !!task.recurring && (!task.todayInstanceId || task.todayState === "cancelled");
  return (
    <article
      ref={setNodeRef}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        pointerStartRef.current = { x: event.clientX, y: event.clientY };
        draggedRef.current = false;
        listeners?.onPointerDown?.(event);
      }}
      onPointerMove={(event) => {
        const start = pointerStartRef.current;
        if (!start || draggedRef.current) return;
        if (Math.abs(event.clientX - start.x) > 5 || Math.abs(event.clientY - start.y) > 5) {
          draggedRef.current = true;
        }
      }}
      onClickCapture={(event) => {
        // A drag that ends over the card must not also trigger its buttons.
        if (!draggedRef.current) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      className={`cursor-grab touch-none rounded-lg border border-line bg-bg px-3 py-2.5 transition-colors hover:border-line-strong hover:bg-surface-2 active:cursor-grabbing ${isDragging ? "opacity-50" : ""}`}>
      <div className="flex items-start gap-1">
      <Button type="button" staticPress variant="ghost" size="iconSm"
        aria-label={hasFragments?`查看任务“${task.title}”的时间片段`:`${task.recurring?"完成今天的":"完成任务"}“${task.title}”`}
        disabled={isRecurringBlocked}
        onClick={()=>{if(hasFragments){onOpen();return;}onComplete();}}>
        {hasFragments?<Layers2 className="h-4 w-4" />:task.todayState==="completed"?<Check className="h-4 w-4 text-success" />:<Circle className="h-4 w-4 text-ink-faint" />}
      </Button>
      <Button type="button" variant="ghost" size="sm" className="h-auto min-w-0 flex-1 shrink justify-start whitespace-normal break-all px-1 py-1 text-left font-medium text-ink"
        aria-label={`打开任务“${task.title}”`}
        onClick={onOpen}>
        {task.title}
      </Button>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-ink-faint">
        <span>{task.recurring?task.todayState==="completed"?"今日已完成":task.todayInstanceId?"今日待完成":"今天无执行":STATUS_LABELS[task.status]}</span>
        {task.project && <span data-quadrant-project={task.id} title={task.project.name} className="max-w-full truncate rounded bg-accent/10 px-1.5 py-0.5 text-accent-strong">{task.project.name}</span>}
        {task.tags.map((tag) => <span key={tag} className="max-w-full break-all rounded bg-surface-2 px-1.5 py-0.5">{tag}</span>)}
      </div>
    </article>
  );
}

export function QuadrantView({ tasks, onSelectTask }: {
  tasks: Task[];
  onSelectTask: (taskId: string) => void;
}) {
  const createTask = useCreateTask();
  const complete=useSetTaskCompleted();
  const [addingPriority, setAddingPriority] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const activeTasks = useMemo(
    () => tasks.filter((task) => task.status !== "completed" && task.status !== "cancelled"),
    [tasks],
  );

  useEffect(() => {
    if (addingPriority !== null) inputRef.current?.focus();
  }, [addingPriority]);

  async function addTask(event: React.FormEvent<HTMLFormElement>, priority: number) {
    event.preventDefault();
    const nextTitle = title.trim();
    if (!nextTitle || createTask.isPending) return;
    setError(null);
    try {
      await createTask.mutateAsync({ title: nextTitle, status: "pending", priority });
      setTitle("");
      setAddingPriority(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建任务失败，请重试。");
    }
  }

  return (
    <main aria-label="四象限任务视图" className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[repeat(4,minmax(230px,1fr))] gap-3 overflow-y-auto bg-bg p-3 xl:grid-cols-2 xl:grid-rows-2 xl:overflow-hidden">
      {TASK_QUADRANTS.map((quadrant) => {
        const group = activeTasks.filter((task) => quadrantForPriority(task.priority).priority === quadrant.priority);
        const isAdding = addingPriority === quadrant.priority;
        return (
          <QuadrantPanel
            key={quadrant.priority}
            priority={quadrant.priority}
            title={quadrant.title}
            color={quadrant.color}
            marker={quadrant.marker}
            group={group}
            isAdding={isAdding}
            error={error}
            titleValue={title}
            inputRef={inputRef}
            onTitleChange={setTitle}
            onToggleAdd={() => {
              setError(null);
              setTitle("");
              setAddingPriority(isAdding ? null : quadrant.priority);
            }}
            onSubmitAdd={(event) => void addTask(event, quadrant.priority)}
            onOpenTask={onSelectTask}
            onCompleteTask={(task) => complete.mutate(
              { id: task.id, completed: task.todayState !== "completed" },
              { onError: (error) => reportMutationError(error, "更新完成状态失败") },
            )}
          />
        );
      })}
    </main>
  );
}
