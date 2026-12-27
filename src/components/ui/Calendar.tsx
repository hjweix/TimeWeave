import { DayPicker } from "react-day-picker";
import { zhCN } from "react-day-picker/locale";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { useState } from "react";
import { Button } from "./Button";
import { addDays, toDateStr } from "../../lib/time";
import { dateFromInput, inputFromDate } from "../../lib/dateTime";

export function Calendar({
  value,
  onSelect,
  min,
  max,
  onClear,
  busyDates,
}: {
  value: string;
  onSelect: (value: string) => void;
  min?: string;
  max?: string;
  onClear?: () => void;
  busyDates?: string[];
}) {
  const selectedDate = value ? dateFromInput(value) : undefined;
  const minDate = min ? dateFromInput(min) : undefined;
  const maxDate = max ? dateFromInput(max) : undefined;
  const today = new Date();
  const todayStr = toDateStr(today);
  const tomorrow = addDays(todayStr, 1);
  const [month, setMonth] = useState(selectedDate ?? (minDate && minDate > today ? minDate : today));
  const [view, setView] = useState<"days" | "months" | "years">("days");
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstYear = Math.floor(year / 12) * 12;
  const [yearPage, setYearPage] = useState(firstYear);
  const busyDays = (busyDates ?? []).map((date) => dateFromInput(date));

  function monthAvailable(nextYear: number, nextMonth: number) {
    return (!minDate || new Date(nextYear, nextMonth + 1, 0) >= minDate)
      && (!maxDate || new Date(nextYear, nextMonth, 1) <= maxDate);
  }

  function chooseYear(nextYear: number) {
    const first = nextYear === minDate?.getFullYear() ? minDate.getMonth() : 0;
    const last = nextYear === maxDate?.getFullYear() ? maxDate.getMonth() : 11;
    setMonth(new Date(nextYear, Math.min(last, Math.max(first, monthIndex)), 1));
    setView("days");
  }

  if (view !== "days") {
    const choosingYear = view === "years";
    return (
      <div className="w-full min-w-0">
        <div className="flex items-center justify-between gap-1 pb-2">
          {choosingYear && <Button type="button" variant="ghost" size="iconSm" aria-label="上一组年份"
            disabled={!!minDate && yearPage <= minDate.getFullYear()} onClick={() => setYearPage(yearPage - 12)}>
            <ChevronsLeft className="h-4 w-4" />
          </Button>}
          <span className="text-sm font-semibold">{choosingYear ? `${yearPage}–${yearPage + 11}` : `${year}年`}</span>
          {choosingYear && <Button type="button" variant="ghost" size="iconSm" aria-label="下一组年份"
            disabled={!!maxDate && yearPage + 11 >= maxDate.getFullYear()} onClick={() => setYearPage(yearPage + 12)}>
            <ChevronsRight className="h-4 w-4" />
          </Button>}
        </div>
        <div role="group" aria-label={choosingYear ? "选择年份" : "选择月份"} className="grid grid-cols-3 gap-1">
          {Array.from({ length: 12 }, (_, index) => {
            const optionYear = yearPage + index;
            const selected = choosingYear ? optionYear === year : index === monthIndex;
            return (
              <Button key={index} type="button" variant="ghost" size="xs" aria-pressed={selected}
                className="h-9 aria-pressed:bg-break-block aria-pressed:text-break-block-ink"
                disabled={choosingYear
                  ? (minDate && optionYear < minDate.getFullYear()) || (maxDate && optionYear > maxDate.getFullYear()) || false
                  : !monthAvailable(year, index)}
                onClick={() => {
                  if (choosingYear) chooseYear(optionYear);
                  else {
                    setMonth(new Date(year, index, 1));
                    setView("days");
                  }
                }}>
                {choosingYear ? `${optionYear}年` : `${index + 1}月`}
              </Button>
            );
          })}
        </div>
        <Button type="button" variant="ghost" size="xs" className="mt-2 w-full" onClick={() => setView("days")}>
          返回日期
        </Button>
      </div>
    );
  }

  return (
    <div className="relative w-full min-w-0">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-between [&>button]:pointer-events-auto">
        <Button type="button" variant="ghost" size="iconSm" aria-label="上一年" disabled={!!minDate && year <= minDate.getFullYear()} onClick={() => chooseYear(year - 1)} className="h-7 w-7">
          <ChevronsLeft className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="iconSm" aria-label="下一年" disabled={!!maxDate && year >= maxDate.getFullYear()} onClick={() => chooseYear(year + 1)} className="h-7 w-7">
          <ChevronsRight className="h-4 w-4" />
        </Button>
      </div>
      <DayPicker
        mode="single"
        required
        locale={zhCN}
        weekStartsOn={1}
        showOutsideDays
        selected={selectedDate}
        onSelect={(selected) => {
          if (selected) onSelect(inputFromDate(selected));
        }}
        disabled={[
          ...(minDate ? [{ before: minDate }] : []),
          ...(maxDate ? [{ after: maxDate }] : []),
        ]}
        month={month}
        onMonthChange={setMonth}
        startMonth={minDate}
        endMonth={maxDate}
        modifiers={busyDays.length > 0 ? { busy: busyDays } : undefined}
        components={{
          DayButton: ({ day, modifiers: dayModifiers, ...buttonProps }) => {
            const busy = !!dayModifiers?.busy;
            const baseLabel = typeof buttonProps["aria-label"] === "string" ? buttonProps["aria-label"] : undefined;
            // Keep the day picker label order intact: "今天，2026年8月16日，已选择"
            // becomes "今天，2026年8月16日，有任务，已选择".
            const label = baseLabel && busy
              ? (() => {
                  const parts = baseLabel.split("，");
                  return parts.length >= 3
                    ? [...parts.slice(0, 2), "有任务", ...parts.slice(2)].join("，")
                    : `${baseLabel}，有任务`;
                })()
              : baseLabel;
            return (
              <button
                type="button"
                {...buttonProps}
                aria-label={label}
              >
                <span className="flex h-8 w-8 flex-col items-center justify-center">
                  <span>{day.date.getDate()}</span>
                  {busy && (
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 h-1 w-1 rounded-full ${
                        dayModifiers?.selected
                          ? "bg-surface"
                          : dayModifiers?.outside
                            ? "bg-ink-faint/70"
                            : "bg-accent"
                      }`}
                    />
                  )}
                </span>
              </button>
            );
          },
          CaptionLabel: () => (
            <div className="flex items-center gap-0.5">
              <Button type="button" variant="ghost" size="xs" aria-label={`选择年份（${year}年）`}
                title="选择年份"
                className="h-7 gap-1 rounded-md px-2 font-semibold tabular-nums hover:bg-surface-2"
                onClick={() => { setYearPage(firstYear); setView("years"); }}>
                {year}年
                <ChevronDown className="h-3 w-3 text-ink-faint" aria-hidden="true" />
              </Button>
              <span aria-hidden="true" className="text-ink-faint">/</span>
              <Button type="button" variant="ghost" size="xs" aria-label={`选择月份（${monthIndex + 1}月）`}
                title="选择月份"
                className="h-7 gap-1 rounded-md px-2 font-semibold tabular-nums hover:bg-surface-2"
                onClick={() => setView("months")}>
                {monthIndex + 1}月
                <ChevronDown className="h-3 w-3 text-ink-faint" aria-hidden="true" />
              </Button>
            </div>
          ),
          PreviousMonthButton: (props) => (
            <button type="button" aria-label="上一月" title="上一月" {...props}>
              <ChevronLeft className="h-4 w-4" />
            </button>
          ),
          NextMonthButton: (props) => (
            <button type="button" aria-label="下一月" title="下一月" {...props}>
              <ChevronRight className="h-4 w-4" />
            </button>
          ),
        }}
        footer={
          <>
          {onClear && <Button type="button" variant="ghost" size="xs" className="h-8 flex-1" onClick={onClear}>清除日期</Button>}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onSelect(todayStr)}
            className="h-8 flex-1"
            disabled={!!((min && todayStr < min) || (max && todayStr > max))}
          >
            今天
          </Button>
          <Button type="button" variant="ghost" size="xs" className="h-8 flex-1 text-break-block-ink"
            disabled={!!((min && tomorrow < min) || (max && tomorrow > max))}
            onClick={() => onSelect(tomorrow)}>明天</Button>
          </>
        }
        classNames={{
          root: "w-full select-none",
          months: "flex flex-col",
          month: "w-full",
          month_caption: "relative flex h-9 items-center justify-center",
          caption_label: "text-sm font-semibold text-ink",
          nav: "pointer-events-none absolute inset-x-7 top-0 z-10 flex items-center justify-between [&>button]:pointer-events-auto",
          button_previous: "flex h-7 w-7 items-center justify-center rounded-md text-ink-faint outline-none transition-[color,background-color,box-shadow] hover:bg-surface-2 hover:text-ink focus-visible:shadow-[0_0_0_3px_var(--ring-accent-16)]",
          button_next: "flex h-7 w-7 items-center justify-center rounded-md text-ink-faint outline-none transition-[color,background-color,box-shadow] hover:bg-surface-2 hover:text-ink focus-visible:shadow-[0_0_0_3px_var(--ring-accent-16)]",
          chevron: "h-4 w-4",
          month_grid: "mt-2 w-full border-collapse",
          weekdays: "border-b border-line pb-1.5",
          weekday: "h-8 w-8 text-center text-[11px] font-medium text-ink-faint",
          week: "mt-0.5",
          day: "p-0",
          day_button:
            "flex h-8 w-8 items-center justify-center rounded-lg text-sm text-ink outline-none transition-[color,background-color,box-shadow] hover:bg-surface-2 focus-visible:shadow-[0_0_0_3px_var(--ring-accent-16)]",
          selected: "[&>button]:bg-break-block-ink [&>button]:text-surface [&>button]:hover:bg-break-block-ink",
          today: "[&>button]:font-bold [&>button]:underline [&>button]:underline-offset-4",
          disabled: "[&>button]:text-ink-faint/35 [&>button]:hover:bg-transparent [&>button]:hover:text-ink-faint/35",
          outside: "[&>button]:text-ink-faint",
          footer: "mt-2 flex justify-center border-t border-line pt-2",
        }}
      />
    </div>
  );
}
