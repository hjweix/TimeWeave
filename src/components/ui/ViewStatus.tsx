import { CircleDashed, LoaderCircle, type LucideIcon } from "lucide-react";
import { cn } from "../../lib/cn";

export function ViewStatus({ children, loading, icon = CircleDashed, className }: {
  children: string;
  loading?: boolean;
  icon?: LucideIcon;
  className?: string;
}) {
  const Icon = loading ? LoaderCircle : icon;
  return (
    <div role="status" className={cn("flex flex-col items-center justify-center gap-2 px-4 py-6 text-center text-xs leading-5 text-ink-muted", className)}>
      <Icon aria-hidden="true" strokeWidth={1.6} className={loading ? "size-4 motion-safe:animate-spin" : "size-5 text-ink-faint"} />
      <span>{children}</span>
    </div>
  );
}
