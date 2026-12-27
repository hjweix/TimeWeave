import { ScheduleActions, scheduleDialogSize, durationChoice } from "./ScheduleDialogLayout";
import { useRef, useState } from "react";
import { useUserScheduleAction } from "../hooks/useData";
import { formatErrorMessage } from "../lib/errorMessage";
import { formatOverdueDuration } from "../lib/dateTime";
import { dateTimeFromMinutes, timeOfMinutes, todayStr } from "../lib/time";
import { landscapeSegments } from "../lib/timeLandscape";
import { firstFit, freeWindows } from "../lib/trialSlots";
import type { Task, TimeBlock } from "../types";
import { Button, Select } from "./ui/FormControls";
import { Dialog, DialogDescription, DialogTitle } from "./ui/Dialog";

export function TrialDialog({ date, now, tasks, blocks, onClose, onSaved, refresh }: {
  date: string; now: Date; tasks: Task[]; blocks: TimeBlock[];
  onClose: () => void; onSaved: (id: string) => void; refresh: () => void;
}) {
  const [id, setId] = useState(tasks[0]?.id ?? "");
  const [duration, setDuration] = useState(30);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const action = useUserScheduleAction();
  const task = tasks.find(t => t.id === id);
  const from = now.getHours() * 60 + now.getMinutes();
  const gaps = freeWindows(from, landscapeSegments(date, blocks));
  const slot = firstFit(gaps, duration);

  async function confirm() {
    if (!slot || !task || saving.current) return;
    const clock = new Date();
    if (todayStr() !== date || clock.getHours() * 60 + clock.getMinutes() > slot.start) {
      refresh();
      setError("时间已变化，请重新核对预览。");
      return;
    }
    saving.current = true;
    try {
      const result = await action.mutateAsync({
        type: "create_planned", taskId: task.id, kind: "focus", requireFree: true,
        startAt: dateTimeFromMinutes(date, slot.start), endAt: dateTimeFromMinutes(date, slot.end),
      });
      onSaved(result.id);
    } catch (cause) {
      refresh();
      setError(formatErrorMessage(cause, "安排失败，请重新核对时间。"));
    } finally {
      saving.current = false;
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving.current) onClose(); }} className={`${scheduleDialogSize} max-w-sm`}>
    <div className="space-y-4 overflow-y-auto p-5">
      <div>
        <DialogTitle className="text-lg font-semibold">试排一件事</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-ink-muted">从今天剩余的空档里找一段专注时间。</DialogDescription>
      </div>
      {tasks.length ? <>
        <Select ariaLabel="试排任务" disabled={action.isPending} value={task?.id ?? ""} onValueChange={v => { setId(v); setError(""); }}
          options={tasks.map(t => ({ value: t.id, label: t.title }))} />
        {!task && <p role="alert">任务已变化，请重新选择。</p>}
        <div className="flex gap-2" role="group" aria-label="试排时长">
          {[15, 30, 45].map(n => <Button key={n} size="sm" variant="outline" className={`flex-1 ${durationChoice}`}
            aria-pressed={duration === n} disabled={action.isPending} onClick={() => { setDuration(n); setError(""); }}>{n} 分钟</Button>)}
        </div>
        <div role="status" className="rounded-xl bg-surface-2 p-4 text-sm">
          {slot ? <>
            <div className="text-xl font-semibold tabular-nums">{timeOfMinutes(slot.start)} – {timeOfMinutes(slot.end)}</div>
            <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-raised"><span className="bg-break" style={{ width: 100 * duration / (duration + slot.remaining) + "%" }} /></div>
            <p className="mt-2 text-xs text-ink-muted">{slot.remaining ? "这段空档还留有 " + formatOverdueDuration(slot.remaining) : "刚好用完这段空档"} · 确认后才写入</p>
          </> : "今天没有能排下 " + duration + " 分钟的连续空档，请缩短时长或改天安排。"}
        </div>
      </> : <p className="text-sm text-ink-muted">暂无可试排的任务，先在收件箱快速记录一件事吧。</p>}
    </div>
    <ScheduleActions message={error}>
      <Button variant="ghost" disabled={action.isPending} onClick={onClose}>取消</Button>
      <Button disabled={!slot || !task || action.isPending} onClick={() => void confirm()}>确认安排</Button>
    </ScheduleActions>
  </Dialog>;
}
