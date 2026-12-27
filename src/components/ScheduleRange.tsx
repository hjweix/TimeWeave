import { CalendarDays, Clock3 } from "lucide-react";
import { formatDateHeading, minutesOfDateTime, timeOfMinutes } from "../lib/time";
import { durationPresets, minutesFromClock } from "../lib/dateTime";
import { LAST_VALID_MINUTE, SNAP_MINUTES } from "../lib/timeline";
import { dayLayoutBlock } from "../lib/timeLandscape";
import type { TimeBlock } from "../types";
import { Button, DurationSelect, TimeInput } from "./ui/FormControls";

export function DurationShortcuts({duration, onChange, max = Infinity}: {
  duration: number; onChange: (value:number)=>void; max?: number;
}) {
  return <div role="group" aria-label="常用时长" className="tw-durations">
    {durationPresets().filter(m => m <= 90).map(m =>
      <button type="button" key={m} aria-pressed={duration===m} disabled={m>max}
        aria-label={m+" 分钟"} onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          onChange(m);
        }}>{m} 分</button>)}
  </div>;
}

function nextInterval(blocks: TimeBlock[], date: string, start: number, end: number) {
  let earliest = Infinity;
  let overlap = 0;
  for (const block of blocks) {
    const part = dayLayoutBlock(date, block);
    if (!part) continue;
    const from = minutesOfDateTime(part.startAt);
    const to = minutesOfDateTime(part.endAt);
    if (to <= start) continue;
    earliest = Math.min(earliest, from);
    if (from < end) overlap++;
  }
  if (overlap) return <span className="text-warning">与 {overlap} 项安排重叠，仍可创建</span>;
  if (!Number.isFinite(earliest)) return "当天没有后续安排";
  return earliest === end ? "结束后紧接下一项安排" : "距下一项安排还有 " + (earliest - end) + " 分钟空档";
}

export function ScheduleRange({date, start, duration, blocks, insert, onChange}: {
  date: string; start: number; duration: number; blocks: TimeBlock[]; insert: boolean;
  onChange: (start: number, duration: number) => void;
}) {
  const remaining = LAST_VALID_MINUTE - start;
  const late = duration > remaining;
  const setDuration = (value: number|null) => { if (value !== null) onChange(start,value); };
  return <div className="tw-range">
    <div className="flex items-center gap-2 text-xs text-ink-muted">
      <CalendarDays className="size-4" />{formatDateHeading(date)}
      <DurationSelect compact hasShortcuts={!insert} ariaLabel="持续时间" className="ml-auto" value={duration} onChange={setDuration} />
    </div>
    <div className="tw-time-pair">
      <TimeInput aria-label="开始时间" value={timeOfMinutes(start)} max={timeOfMinutes(LAST_VALID_MINUTE-SNAP_MINUTES)}
        onValueChange={value => onChange(minutesFromClock(value),duration)} />
      <span aria-hidden="true" />
      <TimeInput aria-label="结束时间" min={timeOfMinutes(start+SNAP_MINUTES)} max={timeOfMinutes(LAST_VALID_MINUTE)}
        value={late ? "" : timeOfMinutes(start+duration)} placeholder="超出当日"
        onValueChange={value => setDuration(minutesFromClock(value)-start)} />
    </div>
    {!insert && <DurationShortcuts duration={duration} onChange={setDuration} />}
    <div className="mt-2 flex items-center gap-1.5 text-xs text-break-block-ink" role="status">
      {late ? <>
        <span className="text-warning">当天最晚到 23:55</span>
        <Button type="button" variant="ghost" size="xs" className="ml-auto bg-break-block" onClick={()=>setDuration(remaining)}>缩短至 {remaining} 分钟</Button>
      </> : !insert && <><Clock3 className="size-3.5"/>{nextInterval(blocks,date,start,start+duration)}</>}
    </div>
  </div>;
}
