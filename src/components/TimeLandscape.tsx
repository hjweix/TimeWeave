import { memo, useMemo, type CSSProperties } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Presence } from "./ui/MotionPresence";
import { MOTION_DURATION, MOTION_EASE } from "../lib/motion";
import { kindLabel } from "../lib/share";
import { timeOfMinutes, toDateStr } from "../lib/time";
import { hillContours, landscapeSegments, landscapeWindow } from "../lib/timeLandscape";
import type { TimeBlock } from "../types";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/Tooltip";

// Draw the contours as a single path per summit. The line at its foot
// (not the decorative slope) marks the exact scheduled interval.
const Hill = memo(function Hill({ start, end, kind, done, lane, frameStart, frameEnd }: {
  frameStart: number; frameEnd: number;
  start: number; end: number; kind: TimeBlock["kind"]; done: boolean; lane: number;
}) {
  const reduced = useReducedMotion();
  const foot = 47 - Math.min(12, lane * 3);
  const contours = hillContours(start, end, frameStart, frameEnd);
  return <motion.g data-kind={kind} className="landscape-hill"
    initial={reduced ? false : { opacity: 0, scaleY: .55 }}
    animate={{ opacity: done ? .48 : 1, scaleY: 1 }}
    transition={{ duration: reduced ? 0 : MOTION_DURATION.enter, ease: MOTION_EASE }}
    exit={{ opacity: 0, transition: { duration: reduced ? 0 : MOTION_DURATION.exit } }}
    style={{ originY: 1 }}>
    <path d={contours[0]} fill="currentColor" opacity=".08" />
    <path d={contours.join(" ")} fill="none" stroke="currentColor" strokeWidth=".85" vectorEffect="non-scaling-stroke" />
    <path d={`M${start} ${foot} H${end}`} stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="3" />
  </motion.g>;
});

export function TimeLandscape({ date, blocks, now, filtered, onLocate }: {
  date: string;
  blocks: TimeBlock[];
  now: Date;
  filtered: boolean;
  onLocate: (id: string) => void;
}) {
  const parts = useMemo(() => landscapeSegments(date, blocks), [date, blocks]);
  const minute = now.getHours() * 60 + now.getMinutes();
  const today = date === toDateStr(now);
  const range = landscapeWindow(parts, today ? minute : undefined);
  const span = range.end - range.start;
  const at = (value: number) => (100 * (value - range.start) / span) + "%";
  return (
    <div className="time-landscape" role="group" aria-label={filtered ? "时间山丘，已筛选" : "时间山丘"}>
      <svg viewBox={`${range.start} 0 ${span} 50`} preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 47 Q120 40 240 45 T480 45 T720 45 T960 45 T1200 45 T1440 45 V48 H0Z" fill="var(--color-break)" opacity=".12" />
        <Presence key={date} mode="sync">
        {parts.map(({ block, start, end, lane }) => (
          <Hill key={`${block.id}:${start}:${end}`} start={start} end={end} kind={block.kind}
            frameStart={range.start} frameEnd={range.end} lane={lane.index} done={block.status === "completed"} />
        ))}
        </Presence>
      </svg>
      {today && <span data-landscape-now aria-hidden="true" style={{ left: at(minute) }} />}
      {range.ticks.map(tick => <span className="landscape-hour" key={tick} aria-hidden="true"
        data-endpoint={tick === range.start || tick === range.end || undefined} style={{left: at(tick)}}>
        {String(tick / 60).padStart(2, "0")}:00
      </span>)}
      {parts.map(({ block, start, end, lane }) => {
        const status = block.status === "completed" ? "已完成"
          : block.taskStatus === "completed" ? "任务已完成"
          : today && start <= minute && minute < end ? "进行中" : "已安排";
        const label = timeOfMinutes(start) + " – " + timeOfMinutes(end) + " · " + kindLabel(block.kind) + " · " + status;
        return (
          <Tooltip key={block.id} delayDuration={100}>
            <TooltipTrigger asChild>
              <button type="button" data-landscape-block={block.id} data-kind={block.kind}
                aria-label={block.taskTitle + "，" + label}
                style={{
                  left: at(start), width: (100 * (end - start) / span) + "%",
                  top: 46 * lane.index / lane.count, height: 46 / lane.count,
                  "--lane-top": `${-46 * lane.index / lane.count}px`,
                } as CSSProperties}
                onClick={() => onLocate(block.id)}
              />
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <div className="break-words font-medium">{block.taskTitle}</div>
              <div className="text-xs tabular-nums opacity-80">{label}</div>
            </TooltipContent>
          </Tooltip>
        );
      })}
      {filtered && <span className="landscape-filter">已筛选</span>}
    </div>
  );
}
