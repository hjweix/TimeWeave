import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Pencil } from "lucide-react";
import { cn } from "../../lib/cn";
import { Input } from "./Input";
import { durationPresets, isPresetDuration, normalizeDuration } from "../../lib/dateTime";
import { PickerPanel } from "./PickerPanel";
import { MotionCollapse, MotionIconSwap } from "./MotionPresence";

export function DurationSelect({
  value,
  onChange,
  ariaLabel,
  compact = false,
  hasShortcuts = false,
  allowEmpty = false,
  className,
  disabled = false,
  fallbackLabel,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  ariaLabel: string;
  compact?: boolean;
  hasShortcuts?: boolean;
  allowEmpty?: boolean;
  className?: string;
  disabled?: boolean;
  fallbackLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const discarded = useRef(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const custom = value !== null && !isPresetDuration(value);

  useEffect(() => {
    if (customMode) inputRef.current?.focus();
  }, [customMode]);

  useEffect(() => {
    if (customMode && value !== null) setDraft(String(value));
  }, [customMode, value]);

  function selectPreset(next: number | null) {
    discarded.current = true;
    onChange(next);
    triggerRef.current?.querySelector("button")?.focus({ preventScroll: true });
    setCustomMode(false);
    setOpen(false);
  }

  function commitCustom() {
    if (discarded.current) return;
    const normalized = normalizeDuration(Number(draft));
    if (normalized !== null) {
      selectPreset(normalized);
      return;
    }
    if (value !== null) setDraft(String(value));
  }

  const triggerLabel = value === null ? fallbackLabel ?? "未设置" : custom ? `${value} 分钟（自定义）` : `${value} 分钟`;

  return (
    <div ref={triggerRef} className={cn("relative", className)}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 text-sm text-ink shadow-[0_1px_2px_var(--shadow-drop-04)] outline-none transition-[border-color,box-shadow,background-color] hover:border-line-strong focus-visible:border-accent focus-visible:shadow-[0_0_0_3px_var(--ring-accent-12)] disabled:cursor-not-allowed disabled:opacity-50",
          compact ? "h-8 rounded-md px-2 text-xs" : "h-10",
        )}
      >
        <span className="truncate">{triggerLabel}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-ink-faint" />
      </button>
      <PickerPanel
        label="选择时长"
        open={open}
        onOpenChange={(next) => { setOpen(next); if (!next) { discarded.current = true; setCustomMode(false); } }}
        triggerRef={triggerRef}
        className="w-[220px] p-2"
      >
        <div className="max-h-56 overflow-y-auto">
          {allowEmpty && (
            <DurationOption
              label={fallbackLabel ? "自动计算" : "未设置"}
              active={value === null}
              onSelect={() => selectPreset(null)}
            />
          )}
          {durationPresets().filter(preset => !hasShortcuts || preset > 90).map((preset) => (
            <DurationOption
              key={preset}
              label={`${preset} 分钟`}
              active={value === preset}
              onSelect={() => selectPreset(preset)}
            />
          ))}
          <DurationOption
            label="自定义…"
            active={custom}
            onSelect={() => {
              discarded.current = false;
              setCustomMode(true);
              setDraft(value !== null ? String(value) : "");
            }}
            icon={<Pencil className="h-3.5 w-3.5 text-ink-faint" />}
          />
        </div>
        <MotionCollapse present={customMode}>
          <div className="mt-2 flex items-center gap-2 border-t border-line pt-2">
            <Pencil className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
            <Input
              ref={inputRef}
              type="number"
              min={5}
              step={5}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitCustom}
              onKeyDown={(event) => {
                if (event.key === "Enter") { event.preventDefault(); commitCustom(); }
                if (event.key === "Escape") {
                  setCustomMode(false);
                  setOpen(false);
                }
              }}
              placeholder="分钟（5 的倍数）"
              className="h-8 text-xs"
            />
          </div>
        </MotionCollapse>
      </PickerPanel>
    </div>
  );
}

function DurationOption({
  label,
  active,
  onSelect,
  icon,
}: {
  label: string;
  active: boolean;
  onSelect: () => void;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-sm outline-none transition-[color,background-color] hover:bg-surface-2 focus-visible:shadow-[0_0_0_3px_var(--ring-accent-16)]",
        active ? "bg-break-block text-break-block-ink" : "text-ink",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      <MotionIconSwap stateKey={active ? "active" : "inactive"}>
        {active ? <Check className="h-4 w-4 shrink-0" /> : <span className="h-4 w-4 shrink-0" />}
      </MotionIconSwap>
    </button>
  );
}
