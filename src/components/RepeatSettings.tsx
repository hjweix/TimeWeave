import { useState } from "react";
import { Button, DateInput, NumberInput, Select } from "./ui/FormControls";
import { Dialog, DialogTitle } from "./ui/Dialog";

export type Cadence = "daily" | "weekly" | "monthly" | "yearly";
export type RepeatPreset = Cadence | "none" | "workdays" | "custom";
export interface RepeatDraft {
  cadence: Cadence;
  interval: string;
  weekdays: number;
  startDate: string;
  endDate: string;
  maxOccurrences: string;
}

const units = [
  { value: "daily", label: "天" },
  { value: "weekly", label: "周" },
  { value: "monthly", label: "月" },
  { value: "yearly", label: "年" },
];

export function RepeatSettings({ preset, draft, onPreset, onConfirm, compact, className }: {
  preset: RepeatPreset;
  draft: RepeatDraft;
  onPreset: (preset: Exclude<RepeatPreset, "custom">) => void;
  onConfirm: (draft: RepeatDraft) => void;
  compact?: boolean;
  className?: string;
}) {
  const [editing, setEditing] = useState<RepeatDraft | null>(null);
  return <>
    <Select compact={compact} className={className} ariaLabel="重复频率" value={preset} onValueChange={(value) => {
      if (value === "custom") setEditing({ ...draft });
      else onPreset(value as Exclude<RepeatPreset, "custom">);
    }} deferValue="custom" options={[
      { value: "none", label: "不重复" },
      { value: "daily", label: "每天" },
      { value: "weekly", label: "每周" },
      { value: "monthly", label: "每月" },
      { value: "yearly", label: "每年" },
      { value: "workdays", label: "工作日" },
      { value: "custom", label: "自定义重复", separator: true },
    ]} />
    <Dialog open={!!editing} onOpenChange={(open) => { if (!open) setEditing(null); }}
      className="h-auto max-h-[calc(100dvh-48px)] w-[min(380px,calc(100vw-32px))]">
      {editing && <RepeatEditor initial={editing} onCancel={() => setEditing(null)} onConfirm={(value) => {
        onConfirm(value);
        setEditing(null);
      }} />}
    </Dialog>
  </>;
}

export function RepeatEditor({ initial, onCancel, onConfirm, pending = false }: {
  initial: RepeatDraft;
  onCancel: () => void;
  onConfirm: (draft: RepeatDraft) => void;
  pending?: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const hasBothLimits = !!(initial.endDate && initial.maxOccurrences);
  const [ending, setEnding] = useState(hasBothLimits ? "both" : initial.endDate ? "date" : initial.maxOccurrences ? "count" : "never");
  const usesDate = ending === "date" || ending === "both";
  const usesCount = ending === "count" || ending === "both";
  const validInteger = (value: string) => Number.isSafeInteger(Number(value)) && Number(value) > 0;
  const valid = !!draft.startDate && validInteger(draft.interval)
    && (draft.cadence !== "weekly" || draft.weekdays !== 0)
    && (!usesDate || (!!draft.endDate && draft.endDate >= draft.startDate))
    && (!usesCount || validInteger(draft.maxOccurrences));

  return <div data-repeat-dialog className="overflow-y-auto p-5" onKeyDown={(event) => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
  }}>
    <DialogTitle className="mb-4 text-base font-semibold">自定义重复</DialogTitle>
    <div className="grid gap-3">
      <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-2">
        <span className="text-sm text-ink-muted">每</span>
        <NumberInput aria-label="重复间隔" min={1} value={draft.interval} onValueChange={(interval) => setDraft({ ...draft, interval })} />
        <Select ariaLabel="重复周期" value={draft.cadence} options={units} onValueChange={(cadence) => setDraft({ ...draft, cadence: cadence as Cadence })} />
      </div>
      {draft.cadence === "weekly" && <div className="flex flex-wrap gap-1.5" role="group" aria-label="重复星期">
        {Array.from("一二三四五六日", (day, index) => {
          const bit = 1 << index;
          const checked = !!(draft.weekdays & bit);
          return <Button key={day} type="button" variant={checked ? "default" : "outline"}
            aria-pressed={checked} size="iconSm" className="h-10 w-10 rounded-full text-xs aria-pressed:bg-break-block-ink aria-pressed:text-surface"
            onClick={() => setDraft({ ...draft, weekdays: draft.weekdays ^ bit })}>周{day}</Button>;
        })}
      </div>}
      <div className="grid grid-cols-[5rem_1fr] items-center gap-2 text-sm">
        <span className="text-ink-muted">生效日期</span>
        <DateInput aria-label="生效日期" value={draft.startDate} onValueChange={(startDate) => setDraft({ ...draft, startDate })} />
        <span className="text-ink-muted">结束重复</span>
        <Select ariaLabel="结束重复" value={ending} onValueChange={(value) => {
          if (value === "count" && !draft.maxOccurrences) setDraft({ ...draft, maxOccurrences: "1" });
          setEnding(value);
        }} options={[
          { value: "never", label: "永不结束" },
          { value: "date", label: "按日期结束" },
          { value: "count", label: "按次数结束" },
          ...(hasBothLimits ? [{ value: "both", label: "日期或次数先到即结束" }] : []),
        ]} />
        {usesDate && <div className="col-start-2">
          <DateInput aria-label="停止日期" min={draft.startDate} value={draft.endDate} onValueChange={(endDate) => setDraft({ ...draft, endDate })} />
        </div>}
        {usesCount && <div className="col-start-2">
          <NumberInput aria-label="最多重复次数" min={1} value={draft.maxOccurrences} onValueChange={(maxOccurrences) => setDraft({ ...draft, maxOccurrences })} />
        </div>}
      </div>
    </div>
    <div className="mt-4 flex justify-end gap-2 border-t border-line pt-3">
      <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>取消</Button>
      <Button type="button" className="tw-commit" disabled={!valid || pending} onClick={() => onConfirm({
        ...draft,
        endDate: usesDate ? draft.endDate : "",
        maxOccurrences: usesCount ? draft.maxOccurrences : "",
      })}>确认</Button>
    </div>
  </div>;
}
