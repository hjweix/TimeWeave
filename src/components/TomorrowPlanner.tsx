import { useMemo, useState } from "react";
import { minutesFromClock } from "../lib/dateTime";
import { formatDateHeading, timeOfMinutes } from "../lib/time";
import {
  DAYTIME_RANGE,
  MORNING_RANGE,
  occupiedEntries,
  occupiedOn,
  planTomorrow,
  summarizeTomorrow,
  targetDateTime,
  type Interval,
  type TomorrowMode,
  type TomorrowPlan,
  type TomorrowRange,
  type TomorrowSource,
} from "../lib/tomorrowSlots";
import type { AgentScheduleChange, TimeBlock } from "../types";
import { Button } from "./ui/Button";
import { Dialog, DialogDescription, DialogTitle } from "./ui/Dialog";
import { Select } from "./ui/Select";
import { TimeInput } from "./ui/FormControls";
import { TomorrowLandscape } from "./TomorrowLandscape";

const RANGE_PRESETS = [
  { value: "morning", label: "上午 09:00 – 12:00" },
  { value: "daytime", label: "白天 09:00 – 18:00" },
  { value: "custom", label: "自定义时间段" },
];

/**
 * One axis for both schemes. Switching between "keep the clock time" and
 * "find a free slot" must not rescale the picture and change the impression.
 */
function axisFor(
  range: TomorrowRange,
  occupied: readonly Interval[],
  targets: readonly Interval[],
) {
  const spans = [...occupied, ...targets, range];
  if (!spans.length) return range;
  const start = Math.max(0, Math.floor(Math.min(...spans.map((span) => span.start)) / 60) * 60);
  const end = Math.min(1440, Math.ceil(Math.max(...spans.map((span) => span.end)) / 60) * 60);
  return { start, end: Math.max(end, start + 60) };
}

export function toTomorrowChanges(
  plans: readonly TomorrowPlan[],
  targetDate: string,
): AgentScheduleChange[] {
  const changes: AgentScheduleChange[] = [];
  for (const plan of plans) {
    if (plan.reason !== "keep" && plan.reason !== "moved" && plan.reason !== "conflict") continue;
    plan.source.fragments.forEach((fragment, index) => {
      const target = plan.targets[index];
      if (!target) return;
      changes.push({
        type: "move",
        blockId: fragment.id,
        newStart: targetDateTime(targetDate, target.start),
        newEnd: targetDateTime(targetDate, target.end),
      });
    });
  }
  return changes;
}

export function TomorrowPlanner({
  open,
  targetDate,
  sources,
  targetBlocks,
  readError,
  onRetry,
  selected,
  onToggle,
  onClose,
  onConfirm,
  busy,
  error,
}: {
  open: boolean;
  targetDate: string;
  sources: TomorrowSource[];
  targetBlocks: TimeBlock[];
  readError: string;
  onRetry: () => void;
  selected: string[];
  onToggle: (instanceId: string) => void;
  onClose: () => void;
  onConfirm: (
    changes: AgentScheduleChange[],
    context: { mode: TomorrowMode; range: TomorrowRange },
  ) => void;
  busy: boolean;
  error: string;
}) {
  const [mode, setMode] = useState<TomorrowMode>("fit");
  const [preset, setPreset] = useState("morning");
  const [range, setRange] = useState<TomorrowRange>(MORNING_RANGE);
  const [showOccupancy, setShowOccupancy] = useState(false);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const plans = useMemo(
    () => planTomorrow({ sources, targetDate, targetBlocks, selected: selectedSet, range, mode }),
    [sources, targetDate, targetBlocks, selectedSet, range, mode],
  );
  const summary = summarizeTomorrow(plans);
  const occupied = useMemo(() => occupiedOn(targetDate, targetBlocks), [targetDate, targetBlocks]);
  const occupancy = useMemo(() => occupiedEntries(targetDate, targetBlocks), [targetDate, targetBlocks]);
  const targets = plans.flatMap((plan) => plan.targets);
  const frame = axisFor(range, occupied, targets);
  // A failed read is not an empty tomorrow. Without the real bookings the
  // plan cannot be trusted, so the preview refuses to offer a confirmation.
  const blocked = Boolean(readError);

  const drafts = plans.flatMap((plan) =>
    plan.targets.map((target, index) => ({
      key: `${plan.source.instanceId}:${index}`,
      interval: target,
      state: plan.reason === "conflict" ? ("conflict" as const) : ("draft" as const),
    })),
  );
  const chosen = plans.filter((plan) => selectedSet.has(plan.source.instanceId));

  function changePreset(value: string) {
    setPreset(value);
    if (value === "morning") setRange(MORNING_RANGE);
    if (value === "daytime") setRange(DAYTIME_RANGE);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy && !next) onClose(); }}
      className="h-auto max-h-[85dvh] w-[min(620px,calc(100vw-32px))]">
      <header className="border-b border-line p-4">
        <DialogTitle className="font-semibold">安排到明天</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-ink-muted">
          {formatDateHeading(targetDate)} · 确认前不会改动任何安排。
        </DialogDescription>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {blocked && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-sm text-danger">
            <span className="flex-1">{readError}</span>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onRetry}>重试</Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-surface-2 p-0.5" role="group" aria-label="顺延方式">
            <button type="button" aria-pressed={mode === "same"} disabled={busy}
              onClick={() => setMode("same")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 ${mode === "same" ? "bg-surface text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}>
              按原时段
            </button>
            <button type="button" aria-pressed={mode === "fit"} disabled={busy}
              onClick={() => setMode("fit")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 ${mode === "fit" ? "bg-surface text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}>
              避开冲突
            </button>
          </div>
          {mode === "fit" && (
            <div className="w-44">
              <Select value={preset} onValueChange={changePreset} disabled={busy}
                ariaLabel="寻找空档的范围" compact
                options={RANGE_PRESETS} />
            </div>
          )}
          {mode === "fit" && preset === "custom" && (
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <TimeInput aria-label="空档开始时间" value={timeOfMinutes(range.start)}
                onValueChange={(value) => setRange((current) => {
                  const start = minutesFromClock(value);
                  // The window follows the earlier edit instead of clamping the
                  // field, so either end can move first.
                  return { start, end: Math.max(current.end, start + 5) };
                })} />
              <span>至</span>
              <TimeInput aria-label="空档结束时间" value={timeOfMinutes(range.end)}
                onValueChange={(value) => setRange((current) => {
                  const end = minutesFromClock(value);
                  return { start: Math.min(current.start, end - 5), end };
                })} />
            </div>
          )}
        </div>

        {!blocked && (
          <TomorrowLandscape existing={occupied.map((interval, index) => ({ key: `busy-${index}`, interval }))}
            drafts={drafts} frameStart={frame.start} frameEnd={frame.end} />
        )}

        <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-muted ${blocked ? "hidden" : ""}`}>
          <button type="button" disabled={busy} aria-expanded={showOccupancy}
            onClick={() => setShowOccupancy((open) => !open)}
            className="flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-surface-2 disabled:opacity-60">
            <span aria-hidden="true" className="tw-dawn-key" data-dawn="existing" />明日已有
            <span className="tabular-nums">{occupancy.length}</span>
          </button>
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="tw-dawn-key" data-dawn="draft" />顺延草稿
          </span>
          {summary.conflicts > 0 && (
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="tw-dawn-key" data-dawn="conflict" />重叠
            </span>
          )}
        </div>

        {showOccupancy && (
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface text-xs">
            {occupancy.length === 0 && <li className="px-4 py-2.5 text-ink-muted">明天还没有安排。</li>}
            {occupancy.map((entry) => (
              <li key={entry.id} className="flex items-baseline justify-between gap-3 px-4 py-2">
                <span className="truncate text-ink">{entry.title}</span>
                <span className="shrink-0 tabular-nums text-ink-muted">
                  {timeOfMinutes(entry.start)}–{timeOfMinutes(entry.end)}
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className={blocked ? "hidden" : ""}>
          <h3 className="mb-2 text-xs font-medium text-ink-muted">今天未完成的安排</h3>
          {chosen.length === 0 ? (
            <p className="rounded-xl bg-surface-2 px-3 py-3 text-sm text-ink-muted">
              还没有勾选安排。先在回顾里勾选，再回到这里安排明天。
            </p>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
              {chosen.map((plan) => {
                const original = plan.source.fragments[0];
                const target = plan.targets[0];
                const waiting = plan.reason === "no-room" || plan.reason === "not-eligible";
                return (
                  <li key={plan.source.instanceId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
                    <label className="flex min-w-32 flex-1 items-center gap-2 break-words text-sm text-ink">
                      <input type="checkbox" checked disabled={busy}
                        onChange={() => onToggle(plan.source.instanceId)}
                        aria-label={`取消安排“${plan.source.title}”`} />
                      {plan.source.title}
                    </label>
                    <span className="text-xs tabular-nums text-ink-muted">
                      {original.startAt.slice(11, 16)}–{original.endAt.slice(11, 16)}
                    </span>
                    <span className={`text-xs tabular-nums ${waiting ? "text-warning" : "text-break-block-ink"}`}>
                      {target
                        ? `${timeOfMinutes(target.start)}–${timeOfMinutes(target.end)}`
                        : plan.reason === "not-eligible" ? "保持原位" : "留在今天"}
                    </span>
                    {plan.note && <span className="w-full text-[11px] text-ink-muted">{plan.note}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {error && <p role="alert" className="px-4 pb-2 text-sm text-danger">{error}</p>}

      <footer className="flex flex-wrap items-center gap-2 border-t border-line p-4">
        <p className="mr-auto flex-1 text-xs text-ink-muted">
          {blocked
            ? "读取明天的安排后才能给出方案。"
            : summary.moving > 0
            ? `移动后，今天的安排将减少 ${summary.moving} 项。`
            : "尚未移动任何安排。"}
          {!blocked && summary.staying > 0 && ` ${summary.staying} 项保留在原位。`}
          {!blocked && summary.conflicts > 0 && ` ${summary.conflicts} 项与明日已有安排重叠。`}
        </p>
        <Button variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
        <Button disabled={busy || blocked || summary.moving === 0}
          onClick={() => onConfirm(toTomorrowChanges(plans, targetDate), { mode, range })}>
          {summary.conflicts > 0 ? `仍按原时段移动 ${summary.moving} 项` : `移到明天 ${summary.moving} 项`}
        </Button>
      </footer>
    </Dialog>
  );
}
