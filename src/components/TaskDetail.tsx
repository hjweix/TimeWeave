import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { ScheduleRule, Task, TaskStatus, TimeBlock } from "../types";
import { useAllTimeBlocks, useCreateScheduleRule, useDeleteScheduleRule, useProjects, useScheduleRules, useSetTaskProject, useSetTaskTags, useSetTaskCompleted, useUpdateScheduleRule, useUpdateTask, useUserScheduleAction } from "../hooks/useData";
import { CloseIcon, TrashIcon } from "./Icons";
import { Button, DateInput, Input, Select, TimeInput } from "./ui/FormControls";
import { RepeatEditor, RepeatSettings, type RepeatDraft, type RepeatPreset } from "./RepeatSettings";
import { Dialog, DialogTitle } from "./ui/Dialog";
import { Bookmark, CalendarClock, Pencil, Check, ChevronDown, Flag, FolderOpen, Repeat2, SquareCheck, Circle, X } from "lucide-react";
import { MotionError, MotionItem, Presence } from "./ui/MotionPresence";
import { reportMutationError } from "../lib/mutationError";
import { formatErrorMessage } from "../lib/errorMessage";
import { useSchedulePreview } from "./SchedulePreview";
import { DurationShortcuts } from "./ScheduleRange";
import { minutesFromClock } from "../lib/dateTime";
import { dateOfDateTime, formatClock, timeOfMinutes, toDateStr } from "../lib/time";
import { cn } from "../lib/cn";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/Popover";
import { InspectorResizeHandle } from "./InspectorResizeHandle";
import { ProjectCombobox } from "./ui/ProjectCombobox";

const STATUS_LABELS: Record<TaskStatus,string>={pending:"未完成",completed:"已完成",cancelled:"已取消"};
const TAG_COLORS = ["bg-accent/10 text-accent", "bg-success/10 text-success", "bg-warning/10 text-warning", "bg-danger/10 text-danger"];

function tagColor(tag: string): string {
  const hash = Array.from(tag).reduce((value, char) => (value * 31 + char.codePointAt(0)!) >>> 0, 0);
  return TAG_COLORS[hash % TAG_COLORS.length];
}
const MarkdownEditor = lazy(() =>
  import("./ui/MarkdownEditor").then((module) => ({ default: module.MarkdownEditor })),
);

export function TaskDetail({
  task,
  blockId,
  selectedDate,
  open,
  embedded,
  onClose,
  onRegisterDraftFlusher,
  onUndoableOperation,
  inspectorWidth,
  onInspectorWidthChange,
}: {
  task: Task;
  blockId?: string;
  selectedDate: string;
  open: boolean;
  /**
   * Whether the panel lives inside the shared right rail.
   *
   * The rail owns the width and the separator, so the panel only fills the
   * space it is given.
   */
  embedded?: boolean;
  onClose: () => void;
  onRegisterDraftFlusher?: (flusher: (() => Promise<void>) | null) => void;
  onUndoableOperation?: (id: string) => void;
  inspectorWidth: number;
  onInspectorWidthChange: (width: number) => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [markdown, setMarkdown] = useState(task.markdownContent);
  const [tags, setTags] = useState(task.tags);
  const [tagDraft, setTagDraft] = useState("");
  const [timeEditorBlock, setTimeEditorBlock] = useState<TimeBlock | null | undefined>(undefined);
  const [markdownSaveState, setMarkdownSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const notifySaved = useCallback(() => setSavedAt(performance.now()), []);
  useEffect(() => {
    if (savedAt === null) return;
    const timer = window.setTimeout(() => setSavedAt(null), 1700);
    return () => window.clearTimeout(timer);
  }, [savedAt]);
  const updateTask = useUpdateTask();
  const setTaskTags = useSetTaskTags();
  const setTaskProject = useSetTaskProject();
  const projectsQuery = useProjects();
  const completeTask = useSetTaskCompleted();
  const completeFragment = useUserScheduleAction();
  const deleteTaskAction = useUserScheduleAction();
  const titleReader = useRef(title);
  titleReader.current = title;
  const savedTitle = useRef(task.title);
  const titleSaveInFlight = useRef<Promise<void>|null>(null);
  const flushTitle = useCallback(async () => {
    if (titleSaveInFlight.current) await titleSaveInFlight.current;
    const value = titleReader.current.trim();
    if (!value) { setTitle(savedTitle.current); return; }
    if (value === savedTitle.current) return;
    const save = updateTask.mutateAsync({id:task.id,input:{title:value}}).then(() => {
      savedTitle.current=value;setFieldError(null);notifySaved();
    }).catch(error => { setFieldError(`保存任务标题失败：${formatErrorMessage(error,"请重试")}`);throw error; });
    titleSaveInFlight.current=save;
    try { await save; } finally { if(titleSaveInFlight.current===save)titleSaveInFlight.current=null; }
  },[task.id,updateTask.mutateAsync,notifySaved]);
  const blocksQuery = useAllTimeBlocks();
  const currentBlock = selectCurrentBlock(blocksQuery.data ?? [], task.id, blockId, selectedDate, new Date());


  /**
   * A failed field write shows a specific, actionable message instead of the
   * generic "保存失败" banner, so the user knows which edit was rejected.
   */
  function showFieldError(title: string, error: unknown) {
    setFieldError(`${title}：${formatErrorMessage(error, "请重试")}`);
  }
  const latestMarkdown = useRef(markdown);
  const savedMarkdown = useRef(task.markdownContent);
  const markdownReaderRef = useRef<(() => string) | null>(null);
  const markdownSaveInFlight = useRef<Promise<unknown> | null>(null);
  const markdownSaveFailed = useRef(false);
  const saveTimer = useRef<number | null>(null);

  const flushMarkdown = useCallback(async () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (markdownSaveInFlight.current) await markdownSaveInFlight.current;
    const content = markdownReaderRef.current?.() ?? latestMarkdown.current;
    latestMarkdown.current = content;
    if (content === savedMarkdown.current) {
      markdownSaveFailed.current = false;
      setMarkdownSaveState("saved");
      return;
    }
    setMarkdownSaveState("saving");
    const save = updateTask.mutateAsync({ id: task.id, input: { markdownContent: content } });
    markdownSaveInFlight.current = save;
    try {
      await save;
      savedMarkdown.current = content;
      notifySaved();
      markdownSaveFailed.current = false;
      setMarkdownSaveState(latestMarkdown.current === content ? "saved" : "saving");
    } catch (error) {
      markdownSaveFailed.current = true;
      setMarkdownSaveState("error");
      throw error;
    } finally {
      if (markdownSaveInFlight.current === save) markdownSaveInFlight.current = null;
    }
  }, [task.id, updateTask.mutateAsync, notifySaved]);

  const registerMarkdownReader = useCallback((reader: (() => string) | null) => {
    markdownReaderRef.current = reader;
  }, []);



  useEffect(() => {
    latestMarkdown.current = markdown;
  }, [markdown]);

  useEffect(() => {
    setExpanded(false);
    setSavedAt(null);
    savedTitle.current = task.title;
    setTitle(task.title);
    setMarkdown(task.markdownContent);
    savedMarkdown.current = task.markdownContent;
    markdownSaveFailed.current = false;
    setMarkdownSaveState("saved");
    setTags(task.tags);
    setTagDraft("");
    setFieldError(null);
  }, [task.id]);

  // Debounce markdown autosave.
  useEffect(() => {
    const id = window.setTimeout(() => {
      void flushMarkdown().catch(() => undefined);
    }, 600);
    saveTimer.current = id;
    return () => {
      window.clearTimeout(id);
      if (saveTimer.current === id) saveTimer.current = null;
    };
  }, [markdown, flushMarkdown]);

  // The debounce timer is cancelled when the panel closes. Flush the latest
  // draft so a quick close or task switch cannot silently lose text.
  useEffect(() => {
    const taskId = task.id;
    return () => {
      if (latestMarkdown.current !== savedMarkdown.current) {
        void updateTask.mutateAsync({
          id: taskId,
          input: { markdownContent: latestMarkdown.current },
        }).catch((error) => {
          // The panel is already closing, so there is no inline slot left to
          // show this in. A toast still tells the user the draft was not saved.
          reportMutationError(error, "任务正文保存失败", "草稿未保存，请重新打开任务后重试");
        });
      }
    };
  }, [task.id, updateTask.mutateAsync]);

  function saveTitle() { void flushTitle().catch(()=>undefined); }

  function retryMarkdownSave() {
    void flushMarkdown().catch(() => undefined);
  }

  async function requestClose() {
    if (markdownSaveFailed.current) return;
    try {
      await flushDraft();
      onClose();
    } catch {
      // Each save path already reports its own error. Keep all drafts in place.
    }
  }

  async function deleteTaskNow() {
    if (deleteTaskAction.isPending) return;
    try {
      const result = await deleteTaskAction.mutateAsync({ type: "delete_task", taskId: task.id });
      onUndoableOperation?.(result.id);
      onClose();
    } catch (error) {
      setFieldError(formatErrorMessage(error, "删除任务失败，请重试。"));
    }
  }

  async function saveTags(next: string[]) {
    if (setTaskTags.isPending) return false;
    try {
      await setTaskTags.mutateAsync({ taskId: task.id, tags: next });
      setTags(next);
      notifySaved();
      setFieldError(null);
      return true;
    } catch (error) {
      showFieldError("保存标签失败", error);
      return false;
    }
  }

  async function addTags() {
    const additions = tagDraft.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
    if (!additions.length) return;
    const next = [...new Set([...tags, ...additions])];
    if (next.length === tags.length || await saveTags(next)) setTagDraft("");
  }

  const flushDraft = useCallback(async () => {
    await flushTitle();
    await flushMarkdown();
    if (tagDraft.trim()) {
      const next=[...new Set([...tags,...tagDraft.split(/[,，]/).map(tag=>tag.trim()).filter(Boolean)])];
      if (!await saveTags(next)) throw new Error("标签保存失败，请重试");
      setTagDraft("");
    }
  },[flushTitle,flushMarkdown,tagDraft,tags,setTaskTags.mutateAsync,setTaskTags.isPending]);
  useEffect(()=>{
    onRegisterDraftFlusher?.(flushDraft);
    return ()=>onRegisterDraftFlusher?.(null);
  },[flushDraft,onRegisterDraftFlusher]);
  useEffect(()=>{
    function escape(event:KeyboardEvent) {
      if(event.key!=="Escape"||event.defaultPrevented||!open)return;
      if(document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], [data-picker-panel]'))return;
      event.preventDefault();void requestClose();
    }
    window.addEventListener("keydown",escape);
    return ()=>window.removeEventListener("keydown",escape);
  });
  async function toggleCompletion() {
    try {
      if(currentBlock){
        const operation=await completeFragment.mutateAsync({type:"complete",blockId:currentBlock.id,status:currentBlock.status==="completed"?"planned":"completed"});
        onUndoableOperation?.(operation.id);
      } else await completeTask.mutateAsync({id:task.id,completed:task.status!=="completed"});
      setFieldError(null);
    } catch(error) { showFieldError("更新完成状态失败",error); }
  }
  const displayedStatus=currentBlock?.taskStatus??task.status;

  return (
    <aside
      data-task-inspector
      aria-label="任务详情"
      style={embedded ? undefined : { width: inspectorWidth }}
      className={
        embedded
          ? "relative flex h-full min-h-0 flex-1 flex-col text-ink"
          : "relative flex h-full shrink-0 flex-col border-l border-line bg-surface text-ink"
      }
    >
      <InspectorResizeHandle width={inspectorWidth} onWidthChange={onInspectorWidthChange} />
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">
          任务详情
        </h2>
        <div className="flex items-center gap-1">
          <span role="status" className="mr-1 text-xs text-break-block-ink">
            {!fieldError && markdownSaveState !== "error" && (
              updateTask.isPending || setTaskTags.isPending || setTaskProject.isPending || markdownSaveState === "saving"
                ? "正在保存…" : savedAt !== null && title.trim() === savedTitle.current && !tagDraft.trim() && latestMarkdown.current === savedMarkdown.current
                  ? "已保存" : null)}
          </span>
          <Button
            onClick={() => void deleteTaskNow()}
            disabled={deleteTaskAction.isPending}
            variant="ghost"
            size="iconSm"
            className="hover:bg-danger/10 hover:text-danger"
            title="删除任务"
          >
            <TrashIcon className="h-4 w-4" />
          </Button>
          <Button
            onClick={() => void requestClose()}
            variant="ghost"
            size="iconSm"
            aria-label="关闭任务详情"
          >
            <CloseIcon className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4">
        <Presence>
          {fieldError && markdownSaveState !== "error" && (
            <MotionError key="task-save-error">
              <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                {fieldError}
              </div>
            </MotionError>
          )}
        </Presence>
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            aria-label="切换任务完成状态"
            aria-pressed={displayedStatus === "completed"}
            title={(currentBlock?.fragmentCount ?? 1) > 1 ? "请在时间区域逐段完成" : STATUS_LABELS[displayedStatus]}
            disabled={completeTask.isPending || completeFragment.isPending || (currentBlock?.fragmentCount ?? 1) > 1 || (!currentBlock && task.recurring)}
            onClick={() => void toggleCompletion()}
          >
            {displayedStatus === "completed"
              ? <SquareCheck className="size-4 text-success" aria-hidden="true" />
              : <Circle className="size-4" aria-hidden="true" />}
          </Button>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) saveTitle(); }}
            className="h-auto min-w-0 flex-1 border-0 bg-transparent px-0 py-1 text-xl font-semibold tracking-tight shadow-none hover:border-transparent focus:border-transparent focus-visible:ring-2 focus-visible:ring-accent"
            aria-label="任务标题"
            placeholder="任务标题"
          />
        </div>

        <div data-task-config className="space-y-1 border-b border-line pb-2">
          <ScheduleRulesSection key={`${task.id}:${blockId ?? ""}`} task={task} block={currentBlock} selectedDate={selectedDate}
            blocksQuery={blocksQuery} timeEditorBlock={timeEditorBlock}
            onUndoableOperation={id => { onUndoableOperation?.(id); notifySaved(); }}
            onCloseTimeEditor={() => setTimeEditorBlock(undefined)}
            onEditTime={(target) => setTimeEditorBlock((current) => (current !== undefined && (current?.id ?? null) === (target?.id ?? null) ? undefined : target))} />
          <TaskProperty label="项目" icon={FolderOpen}>
            <ProjectCombobox
              value={task.project?.id ?? null}
              projects={projectsQuery.data ?? []}
              ariaLabel="任务项目"
              disabled={setTaskProject.isPending}
              className="py-0.5"
              onChange={(projectId, projectName) => {
                setTaskProject.mutate(
                  { taskId: task.id, projectId, projectName },
                  {
                    onSuccess: () => { setFieldError(null); notifySaved(); },
                    onError: (error) => showFieldError("保存项目失败", error),
                  },
                );
              }}
            />
          </TaskProperty>
          {(!task.priority || !tags.length || expanded) && <Button type="button" size="xs" variant="ghost" className="px-1.5 text-ink-muted"
            aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
            <ChevronDown className={cn("size-3.5",expanded && "rotate-180")} />{expanded ? "收起属性" : "更多属性"}
          </Button>}
          {(expanded || task.priority > 0) && (
          <TaskProperty label="优先级" icon={Flag}>
            <Select value={String(task.priority)} onValueChange={(value) =>
                updateTask.mutate(
                  {
                    id: task.id,
                    input: { priority: Number(value) },
                  },
                  {
                    onError: (error) =>
                      showFieldError("更新优先级失败", error),
                      onSuccess: () => { setFieldError(null); notifySaved(); },
                  },
                )
              } options={[{ value: "0", label: "无", tone: "neutral" }, { value: "1", label: "低", tone: "success" }, { value: "2", label: "中", tone: "warning" }, { value: "3", label: "高", tone: "danger" }]} ariaLabel="任务优先级" compact className="w-auto max-w-full border-transparent bg-transparent px-2 shadow-none hover:bg-surface-2" />
          </TaskProperty>
          )}
          {(expanded || tags.length > 0 || tagDraft.length > 0) && (
          <TaskProperty label="标签" icon={Bookmark} htmlFor="task-tag-input">
            <div data-task-tag-field className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-surface-2 focus-within:ring-2 focus-within:ring-accent/30">
              {tags.map((tag) => (
                <span key={tag} className={`inline-flex max-w-full items-center gap-1 rounded-md px-2 py-1 text-xs ${tagColor(tag)}`}>
                  <span className="min-w-0 break-all">{tag}</span>
                  <button type="button" aria-label={`删除标签 ${tag}`} disabled={setTaskTags.isPending} onClick={() => void saveTags(tags.filter((item) => item !== tag))} className="rounded p-0.5 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-accent">
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
            <Input
              id="task-tag-input"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                  event.preventDefault();
                  void addTags();
                }
              }}
              readOnly={setTaskTags.isPending}
              placeholder={tags.length ? "添加标签" : "输入标签，按回车添加"}
              className="h-8 min-w-[120px] flex-1 border-0 bg-transparent px-1 shadow-none hover:border-0 focus:border-0 focus:shadow-none"
            />
            </div>
          </TaskProperty>
          )}
        </div>
        <div data-task-content className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3">
            <div className="text-xs font-medium text-ink-muted">任务描述</div>
            <div className="flex items-center gap-2 text-xs" aria-live="polite" role={markdownSaveState === "error" ? "alert" : "status"}>
              {markdownSaveState === "error" && (
                <>
                  <span className="text-danger">保存失败，内容仍保留在编辑器中。</span>
                  <Button type="button" variant="ghost" size="xs" onClick={retryMarkdownSave} className="text-danger">重试</Button>
                </>
              )}
            </div>
          </div>
          <Suspense fallback={
            <div className="min-h-48 flex-1 rounded-lg bg-bg px-3 py-3" role="status" aria-busy="true">
              <span className="text-xs text-ink-muted">加载编辑器…</span>
              <div aria-hidden="true" className="mt-4 space-y-2.5">
                <div className="h-2 w-4/5 rounded-full bg-line" />
                <div className="h-2 w-3/5 rounded-full bg-line" />
                <div className="h-2 w-2/3 rounded-full bg-line" />
              </div>
            </div>
          }>
            <MarkdownEditor compact className="grid min-h-48 max-h-none flex-1 overflow-y-visible rounded-lg bg-transparent shadow-none" placeholder="点击添加任务描述" resetKey={task.id} value={markdown} onChange={setMarkdown} onRegisterMarkdownReader={registerMarkdownReader} />
          </Suspense>
        </div>


        </div>
      </div>
    </aside>
  );
}

function TaskProperty({ label, icon: Icon, htmlFor, children }: {
  label: string;
  icon: typeof CalendarClock;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  const labelContent = <><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}</>;
  const labelStyle = "flex min-h-9 items-center gap-2 text-sm text-ink-muted";

  return (
    <div className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-1">
      {htmlFor ? <label htmlFor={htmlFor} className={labelStyle}>{labelContent}</label> : <span className={labelStyle}>{labelContent}</span>}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function selectCurrentBlock(blocks: TimeBlock[], taskId: string, blockId: string | undefined, date: string, now: Date) {
  const eligible = blocks.filter((block) => block.taskId === taskId && block.status !== "cancelled")
    .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
  const localNow = `${toDateStr(now)}T${now.toTimeString().slice(0, 8)}`;
  const sameDay = eligible.filter((block) => dateOfDateTime(block.startAt) === date);
  return eligible.find((block) => block.id === blockId)
    ?? sameDay.find((block) => block.endAt > localNow)
    ?? sameDay[sameDay.length - 1]
    ?? eligible.find((block) => block.endAt > localNow)
    ?? eligible[eligible.length - 1];
}

function staysInTimeEditor(node: EventTarget | null, root: HTMLElement | null) {
  if (!(node instanceof Element)) return false;
  return !!root?.contains(node) || !!node.closest("[data-picker-panel], [data-radix-select-content]");
}

function TaskTimeEditor({ task, block, fallbackDate, onCancel, onUndoableOperation }: {
  task: Task;
  block: TimeBlock | null;
  fallbackDate: string;
  onCancel: () => void;
  onUndoableOperation?: (id: string) => void;
}) {
  const scheduleAction = useUserScheduleAction();
  const rootRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);
  /**
   * The last pointer target seen on the document.
   *
   * The editor saves itself when the user clicks away. Relying on
   * `document.activeElement` alone is not enough: Safari (WebKit) does not
   * focus a `<button>` on click, so the focused element falls back to the body
   * and the editor would close itself while the user is still working inside
   * it. The pointer target tells us where the interaction really happened.
   */
  const pointerTargetRef = useRef<EventTarget | null>(null);
  const initial = useRef({
    date: block ? dateOfDateTime(block.startAt) : fallbackDate,
    start: block ? formatClock(block.startAt) : "09:00",
    end: block ? formatClock(block.endAt) : "10:00",
  });
  const [date, setDate] = useState(initial.current.date);
  const [start, setStart] = useState(initial.current.start);
  const [end, setEnd] = useState(initial.current.end);
  const [error, setError] = useState<string | null>(null);
  useSchedulePreview(!!date && (!block || date !== initial.current.date || start !== initial.current.start || end !== initial.current.end),
    task.title, date + "T" + start, date + "T" + end);
  const values = { date, start, end };
  const valuesRef = useRef(values);
  valuesRef.current = values;

  useEffect(() => {
    function trackPointer(event: PointerEvent) {
      pointerTargetRef.current = event.target;
    }
    function trackTab(event: KeyboardEvent) {
      if (event.key === "Tab") pointerTargetRef.current = null;
    }
    document.addEventListener("pointerdown", trackPointer, true);
    document.addEventListener("keydown", trackTab, true);
    return () => {
      document.removeEventListener("pointerdown", trackPointer, true);
      document.removeEventListener("keydown", trackTab, true);
    };
  }, []);

  async function commit(explicit = false) {
    if (savingRef.current) return;
    const current = valuesRef.current;
    const unchanged = current.date === initial.current.date && current.start === initial.current.start && current.end === initial.current.end;
    if (unchanged && (block || !explicit)) { onCancel(); return; }
    if (!current.date) { setError("请选择日期。"); return; }
    if (current.start >= current.end) { setError("结束时间必须晚于开始时间。"); return; }
    setError(null);
    savingRef.current = true;
    const startAt = `${current.date}T${current.start}:00`;
    const endAt = `${current.date}T${current.end}:00`;
    try {
      const result = block
        ? await scheduleAction.mutateAsync({ type: "move", blockId: block.id, newStart: startAt, newEnd: endAt })
        : await scheduleAction.mutateAsync({ type: "create", taskId: task.id, startAt, endAt, kind: "focus" });
      onUndoableOperation?.(result.id);
      onCancel();
    } catch (cause) {
      savingRef.current = false;
      setError(formatErrorMessage(cause, "保存时间失败，请重试。"));
    }
  }

  function leaveEditor() {
    window.setTimeout(() => {
      if (!rootRef.current || staysInTimeEditor(document.activeElement, rootRef.current)) return;
      if (staysInTimeEditor(pointerTargetRef.current, rootRef.current)) return;
      void commit();
    }, 0);
  }

  const startMinutes = minutesFromClock(start);
  const duration = minutesFromClock(end) - startMinutes;
  return (
    <div ref={rootRef} aria-label="时间编辑" className="space-y-2 rounded-xl bg-surface-2 p-2.5"
      onBlur={leaveEditor}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          if (!savingRef.current) onCancel();
        }
      }}>
      <DateInput autoFocus aria-label="日期" value={date} onValueChange={setDate} />
      <div className="grid grid-cols-2 gap-2">
        <TimeInput aria-label="开始时间" value={start} onValueChange={setStart} />
        <TimeInput aria-label="结束时间" value={end} onValueChange={setEnd} />
      </div>
      <DurationShortcuts duration={duration} max={1439-startMinutes}
        onChange={minutes => { setEnd(timeOfMinutes(startMinutes+minutes)); setError(null); }} />
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <div className="flex items-center justify-end gap-1">
        <span className="mr-auto text-xs tabular-nums text-ink-muted">{duration>0 && duration+" 分钟"}</span>
        <Button size="xs" variant="ghost" disabled={scheduleAction.isPending} onClick={onCancel}>取消</Button>
        <Button size="xs" className="tw-commit" disabled={scheduleAction.isPending}
          onClick={()=>void commit(true)}>{scheduleAction.isPending ? "保存中…" : block ? "完成" : "安排"}</Button>
      </div>
      <p className="text-[11px] text-ink-muted">更改后点击别处即自动保存，Esc 取消。</p>
    </div>
  );
}

function formatTaskRange(block: TimeBlock, year: string) {
  function formatDate(value: string) {
    const [y, m, d] = dateOfDateTime(value).split("-");
    return `${y === year ? "" : `${y}年`}${Number(m)}月${Number(d)}日`;
  }
  const end = dateOfDateTime(block.startAt) === dateOfDateTime(block.endAt)
    ? formatClock(block.endAt)
    : `${formatDate(block.endAt)} ${formatClock(block.endAt)}`;
  return `${formatDate(block.startAt)} ${formatClock(block.startAt)}–${end}`;
}

function TaskTimeRow({ task, primary, blocksQuery, onUndoableOperation, onEditTime, repeatAction, timeEditorBlock, onCloseTimeEditor, selectedDate }: {
  task: Task;
  primary?: TimeBlock;
  blocksQuery: ReturnType<typeof useAllTimeBlocks>;
  onUndoableOperation?: (id: string) => void;
  onEditTime: (block: TimeBlock | null) => void;
  repeatAction: React.ReactNode;
  timeEditorBlock?: TimeBlock | null;
  onCloseTimeEditor: () => void;
  selectedDate: string;
}) {
  const scheduleAction = useUserScheduleAction();
  const [error, setError] = useState<string | null>(null);
  const editing = timeEditorBlock !== undefined;
  const editButton = useRef<HTMLButtonElement>(null);
  return (
    <section aria-label="时间安排" className="space-y-2">
      {!editing && <div className="flex items-center gap-1">
        {blocksQuery.isError ? (
          <Button size="sm" variant="ghost" onClick={() => void blocksQuery.refetch()}>时间加载失败，重试</Button>
        ) : (
          <Button size="sm" variant="ghost"
            disabled={blocksQuery.isLoading}
            title="编辑时间" ref={editButton}
            className="h-auto min-h-14 w-full min-w-0 justify-start whitespace-normal rounded-xl bg-surface-2 px-3 py-2.5 text-left text-sm font-medium tabular-nums text-ink hover:bg-raised"
            onClick={() => onEditTime(primary ?? null)}
          >
            <CalendarClock className="size-4 shrink-0 text-break-block-ink" />
            <span>{blocksQuery.isLoading ? "加载中…" : primary ? formatTaskRange(primary, String(new Date().getFullYear())) : "设置开始和结束时间"}
              {primary && <span aria-hidden="true" className="block text-xs font-normal text-ink-muted">
                {Math.round((Date.parse(primary.endAt+"Z")-Date.parse(primary.startAt+"Z"))/60000)} 分钟
              </span>}
            </span>
            <Pencil className="ml-auto size-3.5 shrink-0 text-ink-muted" />
          </Button>
        )}
      </div>}
      {editing && (
        <TaskTimeEditor task={task} block={timeEditorBlock ?? null} fallbackDate={selectedDate}
          onCancel={() => {
            onCloseTimeEditor();
            requestAnimationFrame(() => {
              if (document.activeElement === document.body) editButton.current?.focus({preventScroll:true});
            });
          }} onUndoableOperation={onUndoableOperation} />
      )}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <TaskProperty label="重复" icon={Repeat2}>{repeatAction}</TaskProperty>
      {primary?.instanceId && (blocksQuery.data??[]).filter(block=>block.instanceId===primary.instanceId).length>1 && <div aria-label="任务时间片段" className="space-y-1 rounded-lg bg-bg p-2">
        {(blocksQuery.data??[]).filter(block=>block.instanceId===primary.instanceId).map(block=><div key={block.id} className="flex items-center justify-between gap-2 text-xs"><span>{formatClock(block.startAt)} – {formatClock(block.endAt)}</span><Button size="xs" variant="ghost" disabled={scheduleAction.isPending} aria-label={`${block.status==="completed"?"恢复":"完成"}片段 ${formatClock(block.startAt)}`} onClick={()=>void scheduleAction.mutateAsync({type:"complete",blockId:block.id,status:block.status==="completed"?"planned":"completed"}).then(result=>{onUndoableOperation?.(result.id);setError(null);}).catch(cause=>setError(formatErrorMessage(cause,"更新片段失败")))}>{block.status==="completed"?"已完成":"完成此片段"}</Button></div>)}
      </div>}
    </section>
  );
}

const EVERY_DAY = 0b111_1111;
const WORK_DAYS = 0b001_1111;

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const repeatChoices: { value: RepeatPreset; label: string }[] = [
  { value: "none", label: "不重复" }, { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" }, { value: "monthly", label: "每月" },
  { value: "yearly", label: "每年" }, { value: "workdays", label: "工作日" },
  { value: "custom", label: "自定义重复" },
];

function weekdayOf(date: string) {
  return 1 << ((new Date(`${date}T12:00:00`).getDay() + 6) % 7);
}

function rulePreset(rule: ScheduleRule | undefined): RepeatPreset {
  if (!rule?.enabled) return "none";
  if (rule.interval !== 1) return "custom";
  if (rule.cadence !== "weekly") return rule.cadence;
  if (rule.weekdays === WORK_DAYS) return "workdays";
  return rule.weekdays === weekdayOf(rule.startDate) ? "weekly" : "custom";
}

function ScheduleRulesSection({ task, block, selectedDate, blocksQuery, onUndoableOperation, onEditTime, timeEditorBlock, onCloseTimeEditor }: {
  task: Task;
  block?: TimeBlock;
  selectedDate: string;
  blocksQuery: ReturnType<typeof useAllTimeBlocks>;
  onUndoableOperation?: (id: string) => void;
  onEditTime: (block: TimeBlock | null) => void;
  timeEditorBlock?: TimeBlock | null;
  onCloseTimeEditor: () => void;
}) {
  const taskId = task.id;
  const [manageOpen, setManageOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickedRule, setPickedRule] = useState<string>();
  const [custom, setCustom] = useState<RepeatDraft | null>(null);
  const [firstSlot, setFirstSlot] = useState<{ draft: RepeatDraft; start: string; end: string; preset: RepeatPreset } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: rules = [], isLoading, isError } = useScheduleRules(taskId);
  const create = useCreateScheduleRule();
  const update = useUpdateScheduleRule();
  const pending = create.isPending || update.isPending;
  const [adding, setAdding] = useState(false);
  const rule = rules.length === 1 ? rules[0] : rules.find((item) => item.id === pickedRule);
  const enabledCount = rules.filter((item) => item.enabled).length;
  const rulesSummary = rules.length ? `${enabledCount} 条启用 · ${rules.length - enabledCount} 条停用` : "尚未设置重复规则";

  function draftFor(preset: RepeatPreset): RepeatDraft {
    const startDate = rule?.startDate ?? (block ? dateOfDateTime(block.startAt) : selectedDate);
    const cadence = preset === "none" || preset === "custom" ? rule?.cadence ?? "weekly"
      : preset === "workdays" ? "weekly" : preset;
    return {
      startDate, cadence,
      endDate: rule?.endDate ?? "",
      maxOccurrences: rule?.maxOccurrences?.toString() ?? "",
      interval: preset === "none" || preset === "custom" ? String(rule?.interval ?? 1) : "1",
      weekdays: preset === "workdays" ? WORK_DAYS : preset === "weekly" ? weekdayOf(startDate)
        : rule?.weekdays ?? weekdayOf(startDate),
    };
  }

  async function saveQuick(preset: RepeatPreset, draft: RepeatDraft, start?: string, end?: string) {
    if (pending) return;
    if (preset === "none" && !rule) {
      setMenuOpen(false);
      return;
    }
    if (!rule && !block && !start) {
      setMenuOpen(false);
      setCustom(null);
      setFirstSlot({ draft, start: "", end: "", preset });
      return;
    }
    const startTime = rule?.startTime ?? start ?? (block ? formatClock(block.startAt) : "");
    const endTime = rule?.endTime ?? end ?? (block ? formatClock(block.endAt) : "");
    if (!rule && (!startTime || !endTime || startTime >= endTime ||
      (block && dateOfDateTime(block.startAt) !== dateOfDateTime(block.endAt)))) {
      setError("重复规则需要同一天内的起止时间。请在「管理规则」中设置。");
      return;
    }
    setError(null);
    const input = {
      taskId, enabled: preset !== "none", startTime, endTime,
      startDate: draft.startDate, endDate: draft.endDate || null,
      cadence: draft.cadence, interval: Number(draft.interval),
      weekdays: draft.cadence === "weekly" ? draft.weekdays : EVERY_DAY,
      maxOccurrences: draft.maxOccurrences ? Number(draft.maxOccurrences) : null,
      mode: "fixed_slot" as const,
      windowStart: rule?.windowStart ?? null, windowEnd: rule?.windowEnd ?? null,
      durationMinutes: rule?.durationMinutes ?? null,
    };
    try {
      if (rule) await update.mutateAsync({ id: rule.id, input });
      else await create.mutateAsync({
        ...input,
        initialBlockId: block && !block.scheduleRuleId && draft.startDate === dateOfDateTime(block.startAt)
          ? block.id : undefined,
      });
      setMenuOpen(false);
      setCustom(null);
      setFirstSlot(null);
    } catch (error) {
      setError(formatErrorMessage(error, "保存重复规则失败，请重试。"));
    }
  }

  return (
    <section>
      <TaskTimeRow task={task} primary={block} blocksQuery={blocksQuery} onUndoableOperation={onUndoableOperation} onEditTime={onEditTime}
        timeEditorBlock={timeEditorBlock} onCloseTimeEditor={onCloseTimeEditor} selectedDate={selectedDate} repeatAction={
        <Popover open={menuOpen} onOpenChange={(next) => {
          if (pending) return;
          setMenuOpen(next);
          if (next) { setError(null); setPickedRule(undefined); }
        }}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="iconSm" disabled={isLoading || blocksQuery.isLoading || blocksQuery.isError}
              title="设置重复规则" aria-label={`重复规则（${rules.length}）`}
              className={cn("h-auto min-h-9 w-full justify-between px-2 text-sm font-normal text-ink", (menuOpen || enabledCount > 0) && "text-accent")}>
              <span>{repeatChoices.find(choice=>choice.value===rulePreset(rule))?.label??"不重复"}</span><ChevronDown className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent aria-label="设置重复规则" align="start" className="z-[200] w-52 p-1.5">
            {isError ? <p className="p-2 text-xs text-danger">重复规则读取失败。</p>
              : rules.length > 1 && !rule ? rules.map((item) => (
                <Button key={item.id} variant="ghost" size="sm" className="w-full justify-start"
                  onClick={() => setPickedRule(item.id)}>
                  <span className="truncate">{repeatChoices.find((choice) => choice.value === rulePreset(item))?.label} · {item.startDate} {item.startTime}</span>
                </Button>
              )) : repeatChoices.map(({ value, label }) => (
                <Button key={value} type="button" variant="ghost" size="sm" disabled={pending}
                  aria-pressed={rulePreset(rule) === value} className="w-full justify-between aria-pressed:bg-break-block aria-pressed:text-break-block-ink"
                  onClick={() => {
                    const draft = draftFor(value);
                    if (value === "custom") {
                      setMenuOpen(false);
                      setCustom(draft);
                    } else if (rulePreset(rule) === value) {
                      setMenuOpen(false);
                    } else void saveQuick(value, draft);
                  }}>
                  {label}
                  {rulePreset(rule) === value && <Check className="h-4 w-4 text-accent" />}
                </Button>
              ))}
            <Button variant="ghost" size="sm" className="mt-1 w-full justify-start border-t border-line"
              disabled={pending} onClick={() => {
                setMenuOpen(false);
                // 先让下拉菜单完成卸载，再打开弹窗，避免两者的焦点层互相打断。
                window.setTimeout(() => setManageOpen(true), 0);
              }}>管理规则</Button>
            {error && <p role="alert" className="p-2 text-xs text-danger">{error}</p>}
          </PopoverContent>
        </Popover>
      } />
      <Dialog open={!!custom} onOpenChange={(next) => { if (!next && !pending) { setCustom(null); setError(null); } }}
        className="h-auto max-h-[calc(100dvh-48px)] w-[min(380px,calc(100vw-32px))]">
        {custom && <RepeatEditor initial={custom} pending={pending} onCancel={() => { setCustom(null); setError(null); }}
          onConfirm={(draft) => void saveQuick("custom", draft)} />}
        {custom && error && <p role="alert" className="px-5 pb-3 text-xs text-danger">{error}</p>}
      </Dialog>
      <Dialog open={!!firstSlot} onOpenChange={(next) => { if (!next && !pending) { setFirstSlot(null); setError(null); } }}
        className="h-auto w-[min(400px,calc(100vw-32px))]">
        {firstSlot && <div className="space-y-3 p-5">
          <DialogTitle>设置首个重复时段</DialogTitle>
          <Field label="生效日期"><DateInput aria-label="生效日期" value={firstSlot.draft.startDate} onValueChange={(startDate) =>
            setFirstSlot({ ...firstSlot, draft: { ...firstSlot.draft, startDate, weekdays: firstSlot.preset === "weekly" ? weekdayOf(startDate) : firstSlot.draft.weekdays } })} /></Field>
          <Field label="开始时间"><TimeInput aria-label="开始时间" value={firstSlot.start} onValueChange={(start) => setFirstSlot({ ...firstSlot, start })} /></Field>
          <Field label="结束时间"><TimeInput aria-label="结束时间" value={firstSlot.end} onValueChange={(end) => setFirstSlot({ ...firstSlot, end })} /></Field>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={pending} onClick={() => { setFirstSlot(null); setError(null); }}>取消</Button>
            <Button disabled={pending || !firstSlot.start || !firstSlot.end || firstSlot.end <= firstSlot.start}
              onClick={() => void saveQuick(firstSlot.preset, firstSlot.draft, firstSlot.start, firstSlot.end)}>保存规则</Button>
          </div>
        </div>}
      </Dialog>
      <Dialog open={manageOpen} onOpenChange={(next) => { if (!next && !pending) { setManageOpen(false); setAdding(false); setError(null); } }}
        className="h-auto max-h-[calc(100dvh-48px)] w-[min(560px,calc(100vw-32px))]">
        <div id={`schedule-rules-${taskId}`} className="max-h-[calc(100dvh-48px)] space-y-3 overflow-y-auto p-5">
          <DialogTitle>管理重复规则</DialogTitle>
          <div className="text-xs text-ink-muted">{rulesSummary}</div>
          <Presence mode="wait">
            {isLoading ? (
              <MotionItem key="rules-loading" className="text-xs text-ink-faint">正在读取重复安排…</MotionItem>
            ) : isError ? (
              <MotionError key="rules-load-error"><div className="text-xs text-danger">重复规则读取失败。</div></MotionError>
            ) : (
            <MotionItem key="rules-content" className="space-y-3">
              <div className="flex justify-end">{!adding && <Button onClick={() => setAdding(true)} variant="ghost" size="xs" className="text-accent">新增</Button>}</div>
              <Presence>
                {rules.map((rule) => <ScheduleRuleEditor key={rule.id} task={task} rule={rule} inDialog onUndoableOperation={onUndoableOperation} />)}
                {adding && <ScheduleRuleEditor key="new-rule" task={task} initialBlock={block} inDialog onDone={() => setAdding(false)} onClose={() => setAdding(false)} onUndoableOperation={onUndoableOperation} />}
                {!adding && rules.length === 0 && (
                  <MotionItem key="empty-rules">
                    <Button onClick={() => setAdding(true)} variant="outline" size="sm" className="w-full border-dashed text-ink-muted">添加重复规则</Button>
                  </MotionItem>
                )}
              </Presence>
            </MotionItem>
            )}
          </Presence>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
          <div className="flex justify-end">
            <Button variant="ghost" disabled={pending} onClick={() => { setManageOpen(false); setAdding(false); setError(null); }}>关闭</Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}

function ScheduleRuleEditor({ task, rule, initialBlock, onDone, onClose, inDialog }: { task: Task; rule?: ScheduleRule; initialBlock?: TimeBlock; onDone?: () => void; onClose?: () => void; onUndoableOperation?: (id: string) => void; inDialog?: boolean }) {
  const create=useCreateScheduleRule(); const update=useUpdateScheduleRule(); const remove=useDeleteScheduleRule();
  const [draft,setDraft]=useState<RepeatDraft>({cadence:rule?.cadence??"weekly",interval:String(rule?.interval??1),weekdays:rule?.weekdays??WORK_DAYS,startDate:rule?.startDate??initialBlock?.startAt.slice(0,10)??localToday(),endDate:rule?.endDate??"",maxOccurrences:rule?.maxOccurrences?.toString()??""});
  const [start,setStart]=useState(rule?.startTime??initialBlock?.startAt.slice(11,16)??"09:00");
  const [end,setEnd]=useState(rule?.endTime??initialBlock?.endAt.slice(11,16)??"10:00");
  const [from,setFrom]=useState(initialBlock?.startAt.slice(0,10)??localToday());
  const [error,setError]=useState<string|null>(null);
  const pending=create.isPending||update.isPending||remove.isPending;
  async function save(){
    setError(null);
    if(start>=end){setError("结束时间必须晚于开始时间。");return;}
    const input={taskId:task.id,enabled:true,mode:"fixed_slot" as const,startTime:start,endTime:end,startDate:draft.startDate,endDate:draft.endDate||null,cadence:draft.cadence,interval:Number(draft.interval),weekdays:draft.cadence==="weekly"?draft.weekdays:EVERY_DAY,maxOccurrences:draft.maxOccurrences?Number(draft.maxOccurrences):null,fromDate:from};
    try{if(rule)await update.mutateAsync({id:rule.id,input});else await create.mutateAsync({...input,initialBlockId:initialBlock?.id});onDone?.();}catch(error){setError(formatErrorMessage(error,"保存重复规则失败"));}
  }
  return <div className={inDialog ? "space-y-3 rounded-lg border border-line bg-bg p-3" : "space-y-3 border-t border-line py-3"}>
    <RepeatSettings preset="custom" draft={draft} onConfirm={setDraft} onPreset={(preset)=>{
      if(preset==="none"){if(rule)void remove.mutateAsync({id:rule.id,taskId:task.id}).catch(error=>setError(formatErrorMessage(error,"结束重复失败")));else onDone?.();return;}
      setDraft({...draft,cadence:preset==="workdays"?"weekly":preset,weekdays:preset==="workdays"?WORK_DAYS:weekdayOf(draft.startDate),interval:"1"});
    }} />
    <div className="grid grid-cols-2 gap-2"><Field label="开始"><TimeInput aria-label="重复开始时间" value={start} onValueChange={setStart}/></Field><Field label="结束"><TimeInput aria-label="重复结束时间" value={end} onValueChange={setEnd}/></Field></div>
    {rule&&<Field label="从此日期起修改"><DateInput aria-label="重复修改生效日期" value={from} onValueChange={setFrom}/></Field>}
    {error&&<p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="flex justify-end gap-2">{!(inDialog && rule) && <Button variant="ghost" size="xs" onClick={() => (onClose ?? onDone)?.()}>关闭</Button>}{rule&&<Button variant="ghost" size="xs" disabled={pending} onClick={()=>void remove.mutateAsync({id:rule.id,taskId:task.id}).catch(error=>setError(formatErrorMessage(error,"结束重复失败")))}>结束重复</Button>}<Button size="xs" disabled={pending} onClick={()=>void save()}>保存{rule?"本次及以后":""}</Button></div>
  </div>;
}

function Field({label,children}:{label:string;children:React.ReactNode}){return <div className="space-y-1"><div className="text-xs text-ink-muted">{label}</div>{children}</div>;}
