import { Minus, Plus } from "lucide-react";
import { forwardRef, useEffect, useState, type InputHTMLAttributes } from "react";
import { cn } from "../../lib/cn";
import { Input } from "./Input";

type NumberInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "defaultValue" | "onChange"
> & {
  value: string;
  onValueChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Whether the value may be cleared entirely. */
  allowEmpty?: boolean;
};

/**
 * A numeric field with stepper buttons.
 *
 * The native `input[type=number]` spinner is unusable on a desktop pointer
 * and its default height is below the 40px hit target this project requires.
 * This control keeps the native keyboard behaviour (arrow keys, typing,
 * committing on blur) but exposes the steppers as real buttons.
 */
export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(
  (
    {
      value,
      onValueChange,
      min,
      max,
      step = 1,
      allowEmpty = false,
      className,
      onBlur,
      ...props
    },
    ref,
  ) => {
    const [draft, setDraft] = useState(value);
    useEffect(() => setDraft(value), [value]);

    function commit(next: string) {
      const trimmed = next.trim();
      if (!trimmed) {
        if (allowEmpty) {
          setDraft("");
          if (value) onValueChange("");
          return;
        }
        setDraft(value);
        return;
      }
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) {
        setDraft(value);
        return;
      }
      setDraft(trimmed);
      if (trimmed !== value) onValueChange(trimmed);
    }

    function stepBy(delta: number) {
      const base = Number(draft.trim());
      const current = Number.isFinite(base) && draft.trim() !== "" ? base : 0;
      let next = current + delta * step;
      if (min !== undefined) next = Math.max(min, next);
      if (max !== undefined) next = Math.min(max, next);
      const normalized = String(next);
      setDraft(normalized);
      if (normalized !== value) onValueChange(normalized);
    }

    const canDecrease = min === undefined || (Number(draft) || 0) > min;
    const canIncrease = max === undefined || (Number(draft) || 0) < max;

    return (
      <div className={cn("flex items-center gap-1", className)}>
        <button
          type="button"
          aria-label="减少"
          tabIndex={-1}
          disabled={!canDecrease}
          onClick={() => stepBy(-1)}
          className="flex h-10 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-muted outline-none transition-[color,border-color,background-color] hover:border-line-strong hover:text-ink focus-visible:shadow-[0_0_0_3px_rgba(82,102,199,0.16)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <Input
          {...props}
          ref={ref}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => {
            commit(draft);
            onBlur?.(event);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "ArrowUp") {
              event.preventDefault();
              stepBy(1);
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              stepBy(-1);
            }
          }}
          className="h-10 min-w-0 flex-1 text-center tabular-nums"
        />
        <button
          type="button"
          aria-label="增加"
          tabIndex={-1}
          disabled={!canIncrease}
          onClick={() => stepBy(1)}
          className="flex h-10 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-muted outline-none transition-[color,border-color,background-color] hover:border-line-strong hover:text-ink focus-visible:shadow-[0_0_0_3px_rgba(82,102,199,0.16)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  },
);
NumberInput.displayName = "NumberInput";
