import { memo } from "react";
import { clipToDay, hillContours } from "../lib/timeLandscape";
import { minutesOfDateTime } from "../lib/time";
import type { DailySummary } from "../types";

type Peak = { start: number; end: number; done: boolean };

function peaksForDay(summary: DailySummary): Peak[] {
  return summary.timeline.flatMap(item => {
    const span = clipToDay(summary.date, item);
    if (!span || item.status === "cancelled" || item.instanceStatus === "cancelled") return [];
    return [{
      start: minutesOfDateTime(span.startAt), end: minutesOfDateTime(span.endAt),
      done: (item.instanceStatus ?? item.status) === "completed",
    }];
  });
}

// A decorative composition from totals alone. No times, kinds or fragment order.
function abstractPeaks(count: number, completed: number): Peak[] {
  const n = Math.min(7, count);
  return Array.from({ length: n }, (_, i) => {
    const x = 720 + (i - (n - 1) / 2) * (1060 / n);
    const radius = [94, 36, 72, 58, 105, 45, 66][i];
    return { start: x - radius, end: x + radius, done: i < Math.round(n * completed / count) };
  });
}

export const NightLandscape = memo(function NightLandscape({ summary, abstract = false }: {
  summary: DailySummary; abstract?: boolean;
}) {
  const peaks = abstract ? abstractPeaks(summary.scheduledItemCount, summary.completedItemCount) : peaksForDay(summary);
  return <div data-night-landscape aria-hidden="true" className="relative h-full w-full overflow-hidden"
    style={{ background: "radial-gradient(circle at 78% 26%, #ffe2ac 0%, #ffdda3 2.7%, #f5ce842e 2.85%, transparent 17%), linear-gradient(#102437, #24515a 60%, #41746d 79%, #173b44 80%, #112b37)" }}>
    <svg width="100%" height="100%" viewBox="0 0 1440 100" preserveAspectRatio="none">
      {Array.from({ length: 46 }, (_, i) => <ellipse key={i} cx={(i * 283 + 35) % 1440} cy={4 + (i * i * 17 % 48)}
        rx={i % 4 ? 1.5 : 2.7} ry={i % 4 ? .34 : .62} fill="#fff7ce" opacity={.3 + i % 6 / 10} />)}
      <path d="M0 60 Q150 41 306 62 T640 63 T979 55 T1440 58 V80 H0Z" fill="#609183" opacity=".38" />
      <path d="M0 50 Q210 74 374 63 T780 67 T1160 62 T1440 47 V80 H0Z" fill="#193e49" />
      <g transform="translate(0 21) scale(1 1.23)">
        {peaks.map(({ start, end, done }, i) => {
          const paths = hillContours(start, end);
          const ink = done ? "#ffda8f" : "#86d4c5";
          return <g key={i} data-peak={done ? "done" : "open"}>
            <path d={paths[0]} fill="#142f3c" opacity=".84" />
            <path d={paths.join(" ")} stroke={ink} opacity=".65" strokeWidth=".75" vectorEffect="non-scaling-stroke" fill="none" />
            <path d={paths[0]} stroke={ink} strokeWidth="1.25" vectorEffect="non-scaling-stroke" fill="none" />
            <path d={`M${start} 47 H${end}`} stroke={ink} strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </g>;
        })}
      </g>
      {Array.from({ length: 11 }, (_, i) => <path key={i} d={`M${1080 + i * 17 % 45} ${81 + 1.55 * i} h${95 - 6 * i}`}
        stroke="#ffe9bd" strokeWidth=".42" opacity={.7 - i / 17} />)}
    </svg>
  </div>;
});
