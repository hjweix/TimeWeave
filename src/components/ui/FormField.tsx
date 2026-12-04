import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export function FormField({
  label,
  children,
  hint,
  error,
  className,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  error?: string | null;
  className?: string;
}) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="text-[11px] font-medium text-ink-faint">{label}</span>
      {children}
      {error ? <span className="text-[11px] text-danger">{error}</span> : hint ? <span className="text-[11px] text-ink-faint">{hint}</span> : null}
    </label>
  );
}
