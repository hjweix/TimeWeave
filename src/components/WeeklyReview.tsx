import { useQueries } from "@tanstack/react-query";
import { api } from "../api";
import { qk } from "../hooks/useData";
import { addDays, formatDateHeading, formatMinutes, mondayOf } from "../lib/time";
import { Button } from "./ui/Button";
import { NightLandscape } from "./NightLandscape";

export function WeeklyReview({ date, onDateChange, onOpenDay, onBack }: {
  date: string;
  onDateChange: (date: string) => void;
  onOpenDay: (date: string) => void;
  onBack: () => void;
}) {
  const monday = mondayOf(date);
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const summaries = useQueries({
    queries: days.map((day) => ({
      queryKey: qk.summary(day),
      queryFn: () => api.getDailySummary(day),
    })),
  });
  const ready = summaries.every((summary) => summary.isSuccess);
  const totals = summaries.reduce((total, { data }) => ({
    minutes: total.minutes + (data?.scheduledDurationMinutes ?? 0),
    focus: total.focus + (data?.plannedFocusMinutes ?? 0),
  }), { minutes: 0, focus: 0 });
  return (
    <section aria-label="周复盘" className="@container flex h-full w-full flex-col bg-bg text-ink">
      <header className="app-chrome-header flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface py-2 pr-5">
        <Button size="sm" variant="ghost" onClick={onBack}>返回每日复盘</Button>
        <Button size="sm" variant="ghost" onClick={() => onDateChange(addDays(date, -7))}>前一周</Button>
        <h1 aria-live="polite" className="text-sm font-medium tabular-nums">{monday} 至 {days[6]}</h1>
        <Button size="sm" variant="ghost" onClick={() => onDateChange(addDays(date, 7))}>后一周</Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-5 py-6 @[960px]:p-8">
          <h2 className="mb-4 text-xl font-semibold tracking-tight">周复盘</h2>
          <div className="grid grid-cols-2 gap-3 @[800px]:grid-cols-4">
            <div className="flex flex-col justify-center rounded-2xl bg-break-block p-4 text-break-block-ink">
              <span className="text-xs font-medium">本周计划时长</span>
              {ready ? <>
                <strong className="mt-1 text-2xl font-semibold tabular-nums">{formatMinutes(totals.minutes)}</strong>
                <span className="mt-3 text-xs tabular-nums">计划专注 {formatMinutes(totals.focus)}</span>
                <span className="mt-1 text-xs">有安排的日子 {summaries.filter(s => s.data?.scheduledItemCount).length} / 7</span>
              </> : <span role="status" className="mt-2 text-sm">{summaries.some(s => s.isError) ? "部分日期加载失败" : "汇总中…"}</span>}
            </div>
            <ul role="list" className="contents">
              {days.map((day, index) => {
                const summary = summaries[index];
                const data = summary.data;
                const selected = date === day;
                return <li key={day} className={`relative min-w-0 overflow-hidden rounded-2xl border bg-surface transition-colors motion-reduce:transition-none ${selected ? "border-break ring-1 ring-break" : "border-line hover:border-ink-muted"}`}>
                  <div className="h-24 bg-surface-2 @[960px]:h-32">
                    {data && <NightLandscape summary={data} />}
                  </div>
                  <div className="space-y-1.5 p-3">
                    <button type="button" aria-pressed={selected}
                      className="flex w-full flex-wrap items-center justify-between gap-1 text-left text-sm font-semibold after:absolute after:inset-0 focus-visible:after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent"
                      onClick={() => onOpenDay(day)}>
                      {formatDateHeading(day)}
                      {selected && <span aria-hidden="true" className="rounded-md bg-break-block px-1.5 py-0.5 text-[10px] text-break-block-ink">已选</span>}
                    </button>
                    {summary.isError ? <Button className="relative" size="xs" variant="ghost" onClick={() => void summary.refetch()}>重试 {day}</Button>
                      : data ? <p className="flex flex-wrap justify-between gap-1 text-xs tabular-nums text-ink-muted">
                        {data.scheduledItemCount ? <>
                          <span>完成 {data.completedItemCount} / {data.scheduledItemCount} 项</span>
                          <span>{formatMinutes(data.scheduledDurationMinutes)}</span>
                        </> : "空白日"}
                      </p> : <span role="status" className="text-xs text-ink-muted">加载中…</span>}
                  </div>
                </li>;
              })}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
