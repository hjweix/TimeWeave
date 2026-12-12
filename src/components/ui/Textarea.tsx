import { forwardRef, type TextareaHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        "min-h-24 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 text-sm leading-6 text-ink shadow-[0_1px_2px_var(--shadow-drop-04)] outline-none transition-[border-color,box-shadow,background-color] placeholder:text-ink-faint hover:border-line-strong focus:border-accent focus:shadow-[0_0_0_3px_var(--ring-accent-12)] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger",
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";
