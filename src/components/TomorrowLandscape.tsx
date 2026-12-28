import { memo, useMemo } from "react";
import { timeOfMinutes } from "../lib/time";
import type { Interval } from "../lib/tomorrowSlots";

export type DraftState = "draft" | "conflict";

interface Draft {
  key: string;
  interval: Interval;
  state: DraftState;
}

// The panel draws in a fixed width so a three hour window and a twelve hour
// window produce hills of the same shape. Minutes only decide where a block
// sits, never how tall or wide its hill grows.
const FRAME_WIDTH = 1000;
const BASELINE = 54;

/** A rounded mound that always stays inside the block it belongs to. */
function dome(left: number, right: number, inset: number, rise: number) {
  const a = left + inset;
  const b = right - inset;
  return `M${a} ${BASELINE} C${a} ${BASELINE - rise} ${b} ${BASELINE - rise} ${b} ${BASELINE}`;
}

// The dawn counterpart of the night landscape: same contour language, a
// lighter sky, and dashed summits for work that is only planned.
const Ridge = memo(function Ridge({ left, right, duration, state, label, dashed }: {
  left: number; right: number; duration: number; state: "existing" | DraftState; label: string; dashed?: boolean;
}) {
  const width = Math.max(6, right - left);
  // The height follows the real duration, so the same block keeps its shape
  // whatever the axis covers.
  const height = Math.min(30, 12 + duration * 0.09);
  const dash = dashed ? "5 4" : undefined;
  return <g data-ridge={label} data-dawn={state}>
    <path d={dome(left, right, 0, height)} fill="currentColor" opacity=".1" />
    <path d={dome(left, right, 0, height)} fill="none" stroke="currentColor" strokeWidth="1.1"
      strokeDasharray={dash} vectorEffect="non-scaling-stroke" />
    <path d={dome(left, right, width * 0.16, height * 0.6)} fill="none" stroke="currentColor"
      strokeWidth=".85" strokeDasharray={dash} vectorEffect="non-scaling-stroke" opacity=".7" />
    <path d={dome(left, right, width * 0.32, height * 0.28)} fill="none" stroke="currentColor"
      strokeWidth=".85" strokeDasharray={dash} vectorEffect="non-scaling-stroke" opacity=".45" />
    <path d={`M${left} ${BASELINE} H${right}`} stroke="currentColor" strokeWidth="2.5"
      strokeDasharray={dash} vectorEffect="non-scaling-stroke" />
  </g>;
});

export function TomorrowLandscape({ existing, drafts, frameStart, frameEnd }: {
  existing: { key: string; interval: Interval }[];
  drafts: Draft[];
  frameStart: number;
  frameEnd: number;
}) {
  const span = Math.max(1, frameEnd - frameStart);
  // Only what the axis actually shows counts, so the spoken summary and the
  // picture never disagree.
  const shown = existing.filter((entry) =>
    entry.interval.end > frameStart && entry.interval.start < frameEnd);
  const place = (interval: Interval) => ({
    left: (FRAME_WIDTH * (interval.start - frameStart)) / span,
    right: (FRAME_WIDTH * (interval.end - frameStart)) / span,
    duration: interval.end - interval.start,
  });
  const ticks = useMemo(() => {
    const step = span <= 240 ? 60 : 180;
    const values: number[] = [];
    for (let tick = Math.ceil(frameStart / step) * step; tick <= frameEnd; tick += step) {
      values.push(tick);
    }
    return values;
  }, [frameStart, frameEnd, span]);
  return (
    <div className="tomorrow-landscape" role="img"
      aria-label={`明天的安排与顺延草稿，时间范围 ${timeOfMinutes(frameStart)} 到 ${timeOfMinutes(frameEnd)}`}>
      <svg viewBox={`0 0 ${FRAME_WIDTH} 60`} preserveAspectRatio="none" aria-hidden="true">
        <path className="tomorrow-landscape-sky"
          d="M0 50 Q250 41 500 48 T1000 46 V58 H0Z"
          fill="var(--color-dawn-sky)" opacity=".22" />
        <path d={`M0 ${BASELINE} H${FRAME_WIDTH}`} stroke="var(--color-dawn-sky)" strokeWidth="1" opacity=".55" />
        {shown.map((entry) => (
          <Ridge key={entry.key} {...place(entry.interval)} state="existing" label={entry.key} />
        ))}
        {drafts.map((draft) => (
          <Ridge key={draft.key} {...place(draft.interval)} state={draft.state} dashed label={draft.key} />
        ))}
      </svg>
      <div className="tomorrow-landscape-hours" aria-hidden="true">
        {ticks.map((tick) => (
          <span key={tick} style={{ left: `${(100 * (tick - frameStart)) / span}%` }}>
            {timeOfMinutes(tick)}
          </span>
        ))}
      </div>
      <p className="sr-only">画面包含 {shown.length} 项明日已有安排和 {drafts.length} 项顺延草稿。</p>
    </div>
  );
}
