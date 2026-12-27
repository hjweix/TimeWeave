import { useEffect, useRef } from "react";
import { Clock3, X } from "lucide-react";
import type { Task } from "../types";
import { timeOfMinutes } from "../lib/time";
import { formatOverdueDuration } from "../lib/dateTime";
import { Button } from "./ui/Button";

type Slot = { start: number; end: number; remaining: number };

/** A non-persisted preview: the dashed geometry is the proposed interval,
 * never a real time fragment. Small intervals keep the controls outside the
 * time range instead of pretending a 15-minute arrangement is taller. */
export function InlineTrial({ task, slot, duration, pixelsPerMinute, nowMinutes, nextTitle, busy, error, onDuration, onConfirm, onCancel }: {
  task: Task | undefined;
  slot: Slot | undefined;
  duration: number;
  pixelsPerMinute: number;
  nowMinutes: number;
  nextTitle?: string;
  busy: boolean;
  error: string;
  onDuration: (duration: number) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const controlsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    controlsRef.current?.querySelector<HTMLButtonElement>("[data-trial-duration][aria-pressed='true']")?.focus({ preventScroll: true });
  }, [task?.id]);

  const top = (slot?.start ?? Math.min(nowMinutes, 1395)) * pixelsPerMinute;
  const rangeHeight = slot ? Math.max(6, (slot.end - slot.start) * pixelsPerMinute - 2) : 0;
  const short = rangeHeight < 62;
  return <section
    data-inline-trial data-block role="region" aria-label="试排一件事"
    className="absolute inset-x-2 z-30 min-w-0"
    style={{ top, height: Math.max(rangeHeight, 1) }}
    onPointerDown={(event) => event.stopPropagation()}
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      if (event.key === "Escape" && !busy) { event.preventDefault(); event.stopPropagation(); onCancel(); }
    }}
  >
    {slot && <div data-inline-trial-range className="pointer-events-none absolute inset-x-0 top-0 rounded-xl border border-dashed border-break-block-ink/70 bg-break-block/75" style={{ height: rangeHeight }} />}
    {slot && !short && slot.start === nowMinutes && <div className="pointer-events-none absolute inset-x-2 bottom-full mb-2 flex min-w-0 items-center gap-1.5 text-xs text-ink-muted" aria-label="当前可用空档">
      <Clock3 className="size-3.5 shrink-0 text-danger" aria-hidden="true" />
      <span className="truncate">{nextTitle ? `距离「${nextTitle}」还有` : "当前空档可用"}</span><strong className="shrink-0 tabular-nums text-ink">{formatOverdueDuration(duration + slot.remaining)}</strong>
    </div>}
    <div ref={controlsRef} className={`relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2.5 ${short ? "border border-line bg-surface shadow-lg" : "min-h-full bg-break-block/70"}`} style={slot && short ? { top: -6, transform: "translateY(-100%)" } : undefined}>
      <div className="min-w-0 flex-1 basis-40">
        <div className="flex min-w-0 items-center gap-2 text-break-block-ink">
          <h3 className="min-w-0 truncate text-sm font-semibold" title={task?.title}>{task?.title ?? "任务已变更"}</h3>
          <span className="shrink-0 rounded bg-break-block-ink/10 px-1.5 py-0.5 text-[10px] font-semibold">试排</span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-ink-muted" role="status">
          {slot ? <><span>{timeOfMinutes(slot.start)} – {timeOfMinutes(slot.end)} · {duration} 分钟</span><span className="text-break-block-ink">{slot.remaining ? `留出 ${formatOverdueDuration(slot.remaining)} 空白` : "刚好用完这段空档"}</span></> : <span>今天没有能容纳此时长的连续空档</span>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1" role="group" aria-label="试排时长">
        {[15, 30, 45].map(n => <Button key={n} data-trial-duration size="sm" variant="ghost" aria-label={`${n} 分钟`} aria-pressed={duration === n} disabled={busy}
          className="min-h-10 min-w-10 px-2 text-break-block-ink aria-pressed:bg-surface aria-pressed:font-semibold aria-pressed:shadow-sm"
          onClick={() => onDuration(n)}>{n} 分<span className="sr-only">钟</span></Button>)}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="sm" className="min-h-10 gap-1.5 bg-break-block-ink text-surface hover:bg-break-block-ink/90" disabled={!task || !slot || busy} onClick={onConfirm}>
          <Clock3 className="size-3.5" aria-hidden="true" />{busy ? "安排中…" : "确认安排"}
        </Button>
        <Button size="iconSm" variant="ghost" className="min-h-10 min-w-10" aria-label="取消试排" title="取消试排" disabled={busy} onClick={onCancel}><X className="size-4" /></Button>
      </div>
      {error && <p role="alert" className="basis-full text-xs text-danger">{error}</p>}
    </div>
  </section>;
}
