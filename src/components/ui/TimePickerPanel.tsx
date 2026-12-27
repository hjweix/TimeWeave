import { useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { timeOfMinutes } from "../../lib/time";
import { minutesFromClock } from "../../lib/dateTime";
import { Button } from "./Button";

export function TimePickerPanel({ value, onSelect, min, max }: {
  value: string;
  onSelect: (value: string) => void;
  min?: string;
  max?: string;
}) {
  const lower = min ? minutesFromClock(min) : 0;
  const upper = max ? minutesFromClock(max) : 1439;
  const clamp = (m: number) => Math.min(upper, Math.max(lower, m));
  const [draft, setDraft] = useState(() => clamp(value ? minutesFromClock(value) : max ? upper : 540));
  const [hours, setHours] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLButtonElement>(null);
  const hour = Math.floor(draft / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  const chooseHour = (h: number) => {
    setDraft(clamp(h * 60 + draft % 60));
    if (hours) header.current?.focus({preventScroll:true});
    setHours(false);
  };
  const clock = timeOfMinutes(draft);
  return <div data-clock-picker className="shrink-0 space-y-2 tabular-nums" onKeyDown={event => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 5, ArrowDown: -5 }[event.key];
    if (!delta) return;
    if (hours) {
      const step = event.key === "ArrowDown" ? 6 : event.key === "ArrowUp" ? -6 : delta;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-clock-hour]")];
      const target = buttons[buttons.indexOf(event.target as HTMLButtonElement)+step];
      if (target && !target.disabled) { event.preventDefault(); target.focus(); }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setDraft(clamp(draft + delta));
    confirm.current?.focus({ preventScroll: true });
  }}>
    <div className="flex items-center justify-between">
      <Button type="button" size="icon" variant="ghost" aria-label="上一小时" disabled={hour * 60 <= lower}
        onClick={() => chooseHour(hour - 1)}><ChevronLeft className="size-4" /></Button>
      <Button type="button" size="sm" variant="ghost" ref={header} data-picker-focus aria-label="选择小时"
        aria-expanded={hours} onClick={() => setHours(!hours)}>
        {pad(hour)} 时 <ChevronDown className="size-3.5"/>
      </Button>
      <Button type="button" size="icon" variant="ghost" aria-label="下一小时" disabled={(hour + 1) * 60 > upper}
        onClick={() => chooseHour(hour + 1)}><ChevronRight className="size-4" /></Button>
    </div>
    <div key={String(hours)} role="group" aria-label={hours ? "小时" : "选择分钟"}
      className={hours ? "grid grid-cols-6 gap-1" : "grid grid-cols-4 gap-1"}>
      {Array.from({length: hours ? 24 : 12}, (_, i) => {
        const m = hours ? i * 60 : hour * 60 + i * 5;
        const selected = hours ? hour === i : draft === m;
        return <Button type="button" key={m} variant="ghost" size="sm"
          className="h-10 min-w-0 px-0 text-[13px] [@media(max-height:560px)]:h-8 aria-pressed:bg-break-block-ink aria-pressed:text-surface"
          data-clock-hour={hours || undefined} aria-pressed={selected} disabled={m > upper || m + (hours ? 59 : 0) < lower}
          onClick={() => hours ? chooseHour(i) : onSelect(timeOfMinutes(m))}>
          {hours ? pad(i) : timeOfMinutes(m)}
        </Button>;
      })}
    </div>
    <div className="flex items-center justify-between gap-1 border-t border-line pt-2">
      <Button type="button" size="sm" variant="ghost" className="px-2" disabled={draft <= lower}
        onClick={() => setDraft(draft - 1)}>−1 分</Button>
      <Button type="button" size="sm" variant="ghost" className="px-2" disabled={draft >= upper}
        onClick={() => setDraft(draft + 1)}>+1 分</Button>
      <Button type="button" ref={confirm} size="sm" variant="ghost" className="bg-break-block px-3 text-break-block-ink"
        onClick={() => onSelect(clock)}><span aria-live="polite">用 {clock}</span></Button>
    </div>
  </div>;
}
