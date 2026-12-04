import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Button } from "./Button";

export type FieldPickerButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "value" | "children"> & {
  placeholder?: string;
};

export const FieldPickerButton = forwardRef<HTMLButtonElement, FieldPickerButtonProps & {
  value: string;
  icon: ReactNode;
}>(({ value, placeholder, icon, className, onPointerDown, ...props }, ref) => (
  <Button
    {...props}
    ref={ref}
    type="button"
    variant="outline"
    aria-haspopup="dialog"
    data-picker-trigger
    onPointerDown={(event) => {
      event.stopPropagation();
      onPointerDown?.(event);
    }}
    className={cn("h-full min-h-8 w-full justify-between gap-2 px-2.5 text-left text-xs tabular-nums", className)}
  >
    <span className={cn("min-w-0 truncate", !value && "text-ink-faint")}>{value || placeholder}</span>
    <span className="shrink-0 text-ink-faint" aria-hidden="true">{icon}</span>
  </Button>
));
FieldPickerButton.displayName = "FieldPickerButton";
