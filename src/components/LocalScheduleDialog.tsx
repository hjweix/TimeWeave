import { ScheduleActions, scheduleDialogSize, durationChoice } from "./ScheduleDialogLayout";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../api";
import { useApplyAgentSchedule, useTimeBlocks } from "../hooks/useData";
import { matchingTasks, parseLocalSchedule } from "../lib/localSchedule";
import { dateTimeFromMinutes, formatMinutes, minutesOfDateTime, timeOfMinutes, todayStr } from "../lib/time";
import { landscapeSegments } from "../lib/timeLandscape";
import { firstFit, freeWindows } from "../lib/trialSlots";
import { formatErrorMessage } from "../lib/errorMessage";
import type { Task } from "../types";
import { Dialog, DialogDescription, DialogTitle } from "./ui/Dialog";
import { Button } from "./ui/Button";
import { DateInput, TimeInput } from "./ui/FormControls";

const field = "mt-1 block w-full min-w-0 rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus:border-accent";
const example = "明天下午三点安排产品评审，半小时";

function draftFor(text: string, tasks: Task[]) {
  const parsed = parseLocalSchedule(text, todayStr());
  const matches = matchingTasks(tasks, parsed.title);
  return {
    date: parsed.date, time: parsed.time, duration: parsed.duration ?? "",
    query: parsed.title,
    id: matches.length === 1 && matches[0].title === parsed.title ? matches[0].id : "",
  };
}

function earliest(date: string) {
  const now = new Date();
  return date === todayStr() ? now.getHours() * 60 + now.getMinutes() : 0;
}

export function LocalScheduleDialog({ tasks, initial, onClose }: {
  tasks: Task[]; initial: string; onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const [draft, setDraft] = useState(() => draftFor(initial, tasks));
  const [ignored, setIgnored] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ id: string; title: string }>();
  const proposal = useRef("");
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (preview) previewHeading.current?.focus();
  }, [preview]);
  const locked = useRef(false);
  const mounted = useRef(false);
  const apply = useApplyAgentSchedule();
  const { date, time, query, id } = draft;
  const duration = Number(draft.duration);
  const validDuration = Number.isInteger(duration) && duration > 0 && duration < 1440;
  const day = useTimeBlocks(date || todayStr());
  const matches = matchingTasks(tasks, query);
  const titleCounts = new Map<string, number>();
  for (const t of matches) titleCounts.set(t.title, (titleCounts.get(t.title) ?? 0) + 1);
  const taskLabel = (t: Task) => titleCounts.get(t.title) === 1
    ? t.title : [t.title, t.project?.name ?? "未归类", t.id.slice(-6)].join(" · ");
  const task = matches.find(t => t.id === id);
  const start = time ? minutesOfDateTime(date + "T" + time) : -1;
  const end = start + duration;
  const ready = date && date >= todayStr() && validDuration && day.isSuccess && !day.isFetching;
  const gaps = freeWindows(earliest(date), landscapeSegments(date, day.data ?? []));
  const fit = ready && firstFit(gaps, duration);
  const available = ready && end < 1440 && gaps.some(g => start >= g.start && end <= g.end);
  const showFit = fit && !ignored && (!time || !available);
  const conflict = ready && time && !available
    ? start < earliest(date) ? "开始时间已过，请重新选择。"
      : end >= 1440 ? "安排需在当天午夜前结束，请调整时间。"
      : "该时段已有安排，请换个时间。"
    : "";

  function discard() {
    const pending = proposal.current;
    proposal.current = "";
    if (pending) void api.cancelAgentSchedule(pending).catch(() => undefined);
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; discard(); };
  }, []);

  function update(patch: Partial<typeof draft>) {
    setDraft(d => ({ ...d, ...patch }));
    setError("");
    setIgnored(false);
  }

  async function prepare() {
    if (!task || !available || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      if (date < todayStr() || start < earliest(date)) throw new Error("开始时间已过，请重新选择。");
      const result = await api.prepareAgentSchedule([{
        type: "create", taskId: task.id, blockId: crypto.randomUUID(), kind: "focus",
        startAt: dateTimeFromMinutes(date, start), endAt: dateTimeFromMinutes(date, end),
      }]);
      proposal.current = result.id;
      if (!mounted.current) return discard();
      // Recheck the name after the transaction binds the proposal to a snapshot.
      const current = await api.getTask(task.id);
      if (!current || current.status !== "pending" || !current.unscheduled || current.title !== task.title ||
          current.project?.id !== task.project?.id)
        throw new Error("任务已变化，请重新选择。");
      if (mounted.current) setPreview({ id: result.id, title: taskLabel(current) });
    } catch (cause) {
      discard();
      setError(formatErrorMessage(cause, "无法预览，请检查日程后重试。"));
      void day.refetch();
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview || locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      if (date < todayStr() || start < earliest(date)) throw new Error("开始时间已过，请重新选择。");
      await apply.mutateAsync(preview.id);
      proposal.current = "";
      toast.success("已安排「" + preview.title + "」", { description: "可在 Agent 的日程调整记录中撤销。" });
      onClose();
    } catch (cause) {
      discard();
      setPreview(undefined);
      setError(formatErrorMessage(cause, "方案已失效，请重新预览。"));
      void day.refetch();
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !locked.current) onClose(); }} className={`${scheduleDialogSize} max-w-md`}>
    <div className="space-y-4 overflow-y-auto p-5 [@media(max-height:560px)]:space-y-2 [@media(max-height:560px)]:py-3">
      <header>
        <DialogTitle className="text-lg font-semibold">一句话安排</DialogTitle>
        <DialogDescription className="mt-1 text-xs text-ink-muted">仅在本机解析，不发送给模型。确认后才写入日程。</DialogDescription>
      </header>
      {preview ? <section className="space-y-2 rounded-xl bg-break-block p-4 text-break-block-ink">
        <h3 tabIndex={-1} ref={previewHeading} className="break-words font-semibold outline-none">{preview.title}</h3>
        <p className="tabular-nums">{date}　{time} – {timeOfMinutes(end)}</p>
        <p className="text-sm">新增 1 段专注安排 · {formatMinutes(duration)}，保留其他安排。</p>
      </section> : <fieldset className="space-y-3 text-xs text-ink-muted" disabled={busy}>
        <label className="block">用一句话描述，也可以直接填写下方信息
          <input autoFocus className={field} placeholder={example} value={text}
            onChange={event => { setText(event.target.value); update(draftFor(event.target.value, tasks)); }} />
        </label>
        {text && !query && <p>试试「{example}」，或手动选择任务和时间。</p>}
        <label className="block">已有任务
          <select className={field} value={task?.id ?? ""} onChange={event => update({id:event.target.value})}>
            <option value="">{matches.length ? "请选择任务" : "未找到待办任务"}</option>
            {matches.map(t => <option key={t.id} value={t.id}>{taskLabel(t)}</option>)}
          </select>
        </label>
        {!query && !matches.length && <p>暂无可安排的任务，请先在收件箱创建。</p>}
        {query && !task && <div className="flex flex-wrap items-center justify-between gap-1">
          <span>{matches.length ? "请核对并选择匹配的任务。" : tasks.some(t=>t.title === query)
            ? "任务已安排或已结束，请在日历中核对。" : "未找到对应任务，可先在收件箱创建。"}</span>
          <Button size="xs" variant="ghost" onClick={() => update({query:"", id:""})}>查看全部待办</Button>
        </div>}
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">日期
            <DateInput aria-label="日期" className="mt-1 h-9" min={todayStr()} value={date} onValueChange={date=>update({date})}/>
          </div>
          <div className="min-w-0">开始时间
            <TimeInput aria-label="开始时间" className="mt-1 h-9" value={time} onValueChange={time=>update({time})}/>
          </div>
        </div>
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">时长（分钟）<input className={field} type="number" min="1" max="1439" value={draft.duration} onChange={e=>update({duration:e.target.value})}/></label>
          {[15,30,45].map(n=><Button key={n} size="sm" variant="outline" className={durationChoice} aria-pressed={duration===n}
            onClick={()=>update({duration:n, date:date || (text.trim() ? "" : todayStr())})}>{n} 分钟</Button>)}
        </div>
        {!date && validDuration && <p>请选择日期，再查看当天空档。</p>}
        {date && day.isError && <Button size="xs" onClick={()=>void day.refetch()}>无法读取日程，点击重试</Button>}
        {showFit && <section className="rounded-xl bg-break-block p-3 text-break-block-ink" aria-label="空档建议">
          <div className="text-base font-semibold tabular-nums">{timeOfMinutes(fit.start)} – {timeOfMinutes(fit.end)}</div>
          <p className="mt-1">当天最早能放下 {duration} 分钟的连续空档，已避开全部安排。{fit.remaining ? "排完还剩 " + formatMinutes(fit.remaining) + "。" : "刚好填满。"}</p>
          <div className="mt-2 flex gap-2">
            <Button size="xs" onClick={()=>update({time:timeOfMinutes(fit.start)})}>采用时段</Button>
            <Button size="xs" variant="ghost" onClick={()=>setIgnored(true)}>忽略</Button>
          </div>
        </section>}
        {ready && !fit && <p>当天没有足够的连续空档，请缩短时长或更换日期。</p>}
      </fieldset>}
    </div>
    <ScheduleActions message={error || (preview ? "" : date && date < todayStr() ? "请选择今天或以后的日期。" : conflict)}>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
      {preview ? <>
        <Button size="sm" variant="outline" disabled={busy} onClick={()=>{discard();setPreview(undefined);}}>返回修改</Button>
        <Button size="sm" disabled={busy} onClick={()=>void confirm()}>确认并执行</Button>
      </> : <Button size="sm" disabled={busy || !task || !available} onClick={()=>void prepare()}>预览安排</Button>}
    </ScheduleActions>
  </Dialog>;
}
