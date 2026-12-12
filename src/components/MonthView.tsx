import { useMemo } from "react";
import { formatMinutes } from "../lib/time";
import {
  addDays,
  addMonths,
  daysInMonth,
  monthRange,
  mondayOf,
  todayStr,
} from "../lib/time";
import { useTimeBlocksForRange } from "../hooks/useData";
import { Button } from "./ui/Button";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";
import { MotionItem, Presence } from "./ui/MotionPresence";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

export function MonthView({
  date,
  onDateChange,
  onSelectDay,
}: {
  date: string;
  onDateChange: (date: string) => void;
  onSelectDay: (date: string) => void;
}) {
  const [first, last] = monthRange(date);
  const blocksQuery = useTimeBlocksForRange(first, last);
  const blocks = blocksQuery.data ?? [];
  const today = todayStr();

  const byDay = useMemo(() => {
    const map = new Map<string, { count: number; minutes: number }>();
    for (const block of blocks) {
      const day = block.startAt.slice(0, 10);
      const current = map.get(day) ?? { count: 0, minutes: 0 };
      current.count += 1;
      current.minutes += Math.max(
        0,
        (Number(block.endAt.slice(11, 13)) * 60 + Number(block.endAt.slice(14, 16))) -
          (Number(block.startAt.slice(11, 13)) * 60 + Number(block.startAt.slice(14, 16))),
      );
      map.set(day, current);
    }
    return map;
  }, [blocks]);

  const gridStart = mondayOf(first);
  const totalCells = Math.ceil((daysInMonth(date) + ((new Date(`${first}T00:00:00`).getDay() + 6) % 7)) / 7) * 7;
  const cells = Array.from({ length: totalCells }, (_, index) => addDays(gridStart, index));

  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden bg-bg">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="iconSm" aria-label="上个月" onClick={() => onDateChange(addMonths(date, -1))}>
            <ChevronLeftIcon className="h-4 w-4" />
          </Button>
          <h1 className="min-w-32 text-center text-sm font-medium text-ink">
            {new Date(`${first}T12:00:00`).toLocaleDateString("zh-CN", { year: "numeric", month: "long" })}
          </h1>
          <Button variant="ghost" size="iconSm" aria-label="下个月" onClick={() => onDateChange(addMonths(date, 1))}>
            <ChevronRightIcon className="h-4 w-4" />
          </Button>
        </div>
        <Button variant="ghost" size="xs" onClick={() => onDateChange(today)}>
          今天
        </Button>
      </div>

      <div className="grid h-10 grid-cols-7 border-b border-line">
        {WEEKDAYS.map((weekday) => (
          <div key={weekday} className="flex items-center justify-center text-[11px] font-medium text-ink-faint">
            周{weekday}
          </div>
        ))}
      </div>

      <div className="grid flex-1 auto-rows-fr grid-cols-7 overflow-y-auto">
        {cells.map((cell) => {
          const inMonth = cell.slice(0, 7) === first.slice(0, 7);
          const stats = byDay.get(cell);
          const isToday = cell === today;
          const isSelected = cell === date;
          return (
            <button
              key={cell}
              type="button"
              data-month-day={cell}
              aria-current={isToday ? "date" : undefined}
              aria-label={`${cell}${isSelected ? "，当前选中日期" : ""}，${stats?.count ?? 0} 项日程`}
              onClick={() => onSelectDay(cell)}
              className={`flex min-h-16 flex-col items-start gap-1 border-b border-r border-line/60 p-2 text-left outline-none transition-[background-color,box-shadow] hover:bg-surface-2 focus-visible:shadow-[0_0_0_3px_var(--ring-accent-12)] ${
                inMonth ? "bg-bg" : "bg-surface/50"
              }`}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums ${
                  isToday ? "bg-accent-solid font-medium text-white" : isSelected ? "bg-accent/10 font-medium text-accent" : "text-ink-muted"
                }`}
              >
                {Number(cell.slice(8))}
              </span>
              <Presence>
                {stats && stats.count > 0 && (
                  <MotionItem key="month-stats" className="w-full truncate text-[11px] tabular-nums text-ink">
                    {stats.count} 项 · {formatMinutes(stats.minutes)}
                  </MotionItem>
                )}
              </Presence>
            </button>
          );
        })}
      </div>
    </div>
  );
}
