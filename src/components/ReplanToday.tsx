import { ScheduleActions, scheduleDialogSize } from "./ScheduleDialogLayout";
import { useRef, useState } from "react";
import { api } from "../api";
import { useApplyAgentSchedule, usePrepareAgentSchedule } from "../hooks/useData";
import { formatErrorMessage } from "../lib/errorMessage";
import { dateTimeFromMinutes, timeOfMinutes, todayStr } from "../lib/time";
import { movableToday, planToday } from "../lib/trialSlots";
import type { AgentScheduleChange, TimeBlock } from "../types";
import { Button } from "./ui/Button";
import { Dialog, DialogDescription, DialogTitle } from "./ui/Dialog";

function snapshot(blocks: TimeBlock[]) {
  return JSON.stringify([...blocks].sort((a,b) => a.id.localeCompare(b.id)).map(b =>
    [b.id, b.instanceId, b.startAt, b.endAt, b.status, b.taskStatus, b.taskTitle, b.kind,
      b.scheduleRuleId, b.ruleManaged, b.ruleOccurrenceAt, b.fragmentCount, b.splitGroupId]));
}

export function ReplanToday({ date, blocks, visible, onClose, onSaved, refresh }: {
  date: string; blocks: TimeBlock[]; visible: Set<string>; onClose: () => void;
  onSaved: (id: string) => void; refresh: () => void;
}) {
  const [base] = useState(blocks);
  const [from] = useState(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });
  const [selected, setSelected] = useState(new Set<string>());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const prepare = usePrepareAgentSchedule();
  const apply = useApplyAgentSchedule();
  const choices = base.filter(b => visible.has(b.id) && movableToday(date,b))
    .sort((a,b) => a.startAt.localeCompare(b.startAt));
  const plan = planToday(date, from, base, selected);
  const moves: AgentScheduleChange[] = plan.flatMap(({block, start, fit}) =>
    fit && fit.start !== start ? [{
      type: "move", blockId: block.id, newStart: dateTimeFromMinutes(date, fit.start),
      newEnd: dateTimeFromMinutes(date, fit.end),
    }] : []);
  const stale = snapshot(blocks) !== snapshot(base) || plan.some(p => !visible.has(p.block.id));

  async function confirm() {
    if (lock.current || stale || !moves.length) return;
    lock.current = true;
    setBusy(true);
    let proposal: string | undefined;
    try {
      proposal = (await prepare.mutateAsync(moves)).id;
      // Compare after prepare. The transaction then guards all changes up to apply.
      const latest = await api.getTimeBlocksForDay(date);
      const clock = new Date();
      if (snapshot(latest) !== snapshot(base) || todayStr() !== date ||
          plan.some(p => p.fit && p.start !== p.fit.start && p.fit.start < clock.getHours() * 60 + clock.getMinutes())) {
        throw new Error("日程或时间已变化，请关闭后重新预览。");
      }
      const result = await apply.mutateAsync(proposal);
      onSaved(result.id);
    } catch (cause) {
      if (proposal) void api.cancelAgentSchedule(proposal).catch(() => undefined);
      refresh();
      setError(formatErrorMessage(cause, "重排失败，请重新预览。"));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !lock.current) onClose(); }} className={`${scheduleDialogSize} max-w-md`}>
    <div className="space-y-4 overflow-y-auto p-5">
      <DialogTitle className="font-semibold">今日重排</DialogTitle>
      <DialogDescription className="text-sm text-ink-muted">只移动勾选的安排。从 {timeOfMinutes(from)} 起按原顺序寻找空档，保留时长。重复、切分和跨日安排保持原位。</DialogDescription>
      {!choices.length && <p className="text-sm">没有可重排的普通未完成安排。</p>}
      <div className="divide-y divide-line">
        {choices.map(b => {
          const row = plan.find(p => p.block.id === b.id);
          return <label key={b.id} className="flex cursor-pointer items-center gap-3 py-3 text-sm">
            <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={selected.has(b.id)}
              disabled={busy || (!row && selected.size >= 40)}
              onChange={() => {
                const next = new Set(selected);
                if (next.has(b.id)) next.delete(b.id); else next.add(b.id);
                setSelected(next);
                setError("");
              }}/>
            <span className="min-w-0 break-words">{b.taskTitle}
              <span className="block text-xs tabular-nums text-ink-muted">{b.startAt.slice(11,16)} – {b.endAt.slice(11,16)}
                {row && (!row.fit ? " · 空档不足，保留原位" : row.fit.start === row.start ? " · 已在最早空档" :
                  <strong className="text-break-block-ink"> → {timeOfMinutes(row.fit.start)} – {timeOfMinutes(row.fit.end)}</strong>)}
              </span>
            </span>
          </label>;
        })}
      </div>
      {selected.size >= 40 && <p>一次最多选择 40 项。</p>}
    </div>
    <ScheduleActions message={error || (stale ? "日程已改变，请关闭后重新预览。" : "")}>
      <Button variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
      <Button disabled={busy || stale || !moves.length} onClick={() => void confirm()}>确认移动 {moves.length} 项</Button>
    </ScheduleActions>
  </Dialog>;
}
