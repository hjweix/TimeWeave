import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { timeOfMinutes } from "../../lib/time";
import { minutesFromClock } from "../../lib/dateTime";

const HOURS = Array.from({ length: 24 }, (_, index) => index);
const MINUTES = Array.from({ length: 60 }, (_, index) => index);
const pad = (value: number) => String(value).padStart(2, "0");

export function TimePickerPanel({
  value,
  onSelect,
  min,
  max,
}: {
  value: string;
  onSelect: (value: string) => void;
  min?: string;
  max?: string;
}) {
  const currentMinutes = value ? minutesFromClock(value) : 9 * 60;
  const currentHour = Math.floor(currentMinutes / 60);
  const currentMinute = currentMinutes % 60;
  const [selectedHour, setSelectedHour] = useState<number>(currentHour);
  const [selectedMinute, setSelectedMinute] = useState<number>(currentMinute);

  const minMinutes = min ? minutesFromClock(min) : 0;
  const maxMinutes = max ? minutesFromClock(max) : 1439;
  const minuteDisabled = (minute: number) =>
    selectedHour * 60 + minute < minMinutes || selectedHour * 60 + minute > maxMinutes;

  return (
    <div className="flex h-56 gap-2">
      <Column
        ariaLabel="选择小时"
        items={HOURS.map(pad)}
        value={pad(selectedHour)}
        disabled={(hour) => Number(hour) * 60 + 59 < minMinutes || Number(hour) * 60 > maxMinutes}
        onSelect={(hour) => {
          const next = Number(hour);
          setSelectedHour(next);
          const total = next * 60 + selectedMinute;
          setSelectedMinute(Math.max(minMinutes, Math.min(maxMinutes, total)) % 60);
        }}
      />
      <Column
        ariaLabel="选择分钟"
        items={MINUTES.map(pad)}
        value={pad(selectedMinute)}
        disabled={(minute) => minuteDisabled(Number(minute))}
        onSelect={(minute) => onSelect(timeOfMinutes(selectedHour * 60 + Number(minute)))}
      />
    </div>
  );
}

function Column({
  ariaLabel,
  items,
  value,
  disabled,
  onSelect,
}: {
  ariaLabel: string;
  items: string[];
  value: string;
  disabled: (item: string) => boolean;
  onSelect: (item: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabStop = !disabled(value) ? value : items.find((item) => !disabled(item));

  useLayoutEffect(() => {
    const list = listRef.current;
    const option = list?.querySelector<HTMLElement>('button[tabindex="0"]');
    if (list && option) {
      list.scrollTop = option.offsetTop - (list.clientHeight - option.offsetHeight) / 2;
    }
  }, [tabStop]);

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={ariaLabel}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const index = options.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        const next = options[index + (event.key === "ArrowDown" ? 1 : -1)];
        event.preventDefault();
        if (next) {
          options[index].tabIndex = -1;
          next.tabIndex = 0;
          next.focus();
        }
      }}
      className="relative flex-1 overflow-y-auto rounded-lg border border-line bg-bg px-1 py-1 [scrollbar-width:thin]"
    >
      {items.map((item) => {
        const isDisabled = disabled(item);
        const active = item === value;
        return (
          <button
            key={item}
            type="button"
            role="option"
            aria-selected={active}
            tabIndex={item === tabStop ? 0 : -1}
            disabled={isDisabled}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onSelect(item)}
            className={cn(
              "flex h-8 w-full items-center justify-center rounded-md font-mono text-xs tabular-nums outline-none transition-[color,background-color] focus-visible:shadow-[0_0_0_3px_var(--ring-accent-16)]",
              active
                ? "bg-accent-solid font-medium text-white"
                : "text-ink-muted hover:bg-surface-2 hover:text-ink",
              isDisabled && "cursor-not-allowed text-ink-faint/35 hover:bg-transparent hover:text-ink-faint/35",
            )}
          >
            {item}
          </button>
        );
      })}
    </div>
  );
}
