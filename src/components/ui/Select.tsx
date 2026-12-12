import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";

export type SelectTone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface SelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
  icon?: ReactNode;
  tone?: SelectTone;
  separator?: boolean;
}

const toneClass: Record<SelectTone, string> = {
  neutral: "bg-ink-faint",
  accent: "bg-accent",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

export function Select({
  value,
  onValueChange,
  options,
  ariaLabel,
  disabled = false,
  className,
  contentClassName,
  compact = false,
  deferValue,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
  compact?: boolean;
  deferValue?: string;
}) {
  const [open, setOpen] = useState(false);
  const ignoreOpeningEnterRef = useRef(false);
  const deferred = useRef<string | null>(null);
  function selectValue(next: string) {
    if (next === deferValue) deferred.current = next;
    else onValueChange(next);
  }
  const selected = options.find((option) => option.value === value);
  const optionGroups = options.reduce<Array<{ label?: string; options: SelectOption[] }>>((groups, option) => {
    const current = groups[groups.length - 1];
    if (current && current.label === option.group) current.options.push(option);
    else groups.push({ label: option.group, options: [option] });
    return groups;
  }, []);
  // A selected action still needs to open its editor when selected again.
  const renderOption = (option: SelectOption) => (
    <SelectPrimitive.Item
      key={option.value}
      value={option.value}
      disabled={option.disabled}
      data-select-value={option.value}
      onPointerUp={(event) => {
        if (event.pointerType === "mouse" && option.value === value && value === deferValue) selectValue(value);
      }}
      onClick={() => {
        if (option.value === value && value === deferValue) selectValue(value);
      }}
      style={option.separator ? { borderTop: "1px solid var(--color-line)", marginTop: 4, borderTopLeftRadius: 0, borderTopRightRadius: 0 } : undefined}
      className="relative flex h-9 cursor-default select-none items-center gap-2 rounded-lg py-0 pl-2.5 pr-8 text-sm outline-none transition-[color,background-color] data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-surface-2 data-[state=checked]:bg-accent/10 data-[state=checked]:text-accent"
    >
      {option.icon}
      {!option.icon && option.tone && (
        <span className={cn("h-2 w-2 shrink-0 rounded-full", toneClass[option.tone])} />
      )}
      <SelectPrimitive.ItemText className="min-w-0 truncate" title={option.label}>{option.label}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2.5 inline-flex items-center">
        <Check className="h-4 w-4" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
  return (
    <SelectPrimitive.Root
      value={value}
      onValueChange={selectValue}
      disabled={disabled}
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          ignoreOpeningEnterRef.current = true;
          window.setTimeout(() => { ignoreOpeningEnterRef.current = false; }, 0);
        }
        setOpen(nextOpen);
      }}
    >
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 text-sm text-ink shadow-[0_1px_2px_var(--shadow-drop-04)] outline-none transition-[border-color,box-shadow,background-color] hover:border-line-strong focus-visible:border-accent focus-visible:shadow-[0_0_0_3px_var(--ring-accent-12)] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[state=open]:border-accent data-[state=open]:shadow-[0_0_0_3px_var(--ring-accent-12)]",
          compact ? "h-8 rounded-md px-2 text-xs" : "h-10",
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {selected?.icon}
          {!selected?.icon && selected?.tone && (
            <span className={cn("h-2 w-2 shrink-0 rounded-full", toneClass[selected.tone])} />
          )}
          <SelectPrimitive.Value>{selected?.label ?? value}</SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-faint" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          collisionPadding={12}
          onCloseAutoFocus={() => {
            if (!deferred.current) return;
            const next = deferred.current;
            deferred.current = null;
            onValueChange(next);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDownCapture={(event) => {
            if (event.key !== "Enter" || ignoreOpeningEnterRef.current) return;
            const highlighted = event.currentTarget.querySelector<HTMLElement>("[data-select-value][data-highlighted]");
            const nextValue = highlighted?.dataset.selectValue;
            if (!nextValue) return;
            event.preventDefault();
            selectValue(nextValue);
            setOpen(false);
          }}
          className={cn("tw-floating-surface z-[140] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl bg-surface p-1.5 text-ink shadow-[0_0_0_1px_var(--hairline-08),0_16px_42px_var(--shadow-drop-16)]", contentClassName)}
        >
          <SelectPrimitive.ScrollUpButton className="flex h-7 items-center justify-center text-ink-faint">
            <ChevronUp className="h-4 w-4" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport>
            {optionGroups.map((group, index) => group.label ? (
              <SelectPrimitive.Group key={`${group.label}-${index}`}>
                <SelectPrimitive.Label className="px-2.5 pb-1 pt-2 text-[11px] font-semibold text-ink-muted first:pt-1">
                  {group.label}
                </SelectPrimitive.Label>
                {group.options.map(renderOption)}
              </SelectPrimitive.Group>
            ) : group.options.map(renderOption))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex h-7 items-center justify-center text-ink-faint">
            <ChevronDown className="h-4 w-4" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
