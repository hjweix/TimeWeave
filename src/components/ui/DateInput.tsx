import { CalendarDays } from "lucide-react";
import { forwardRef, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { Calendar } from "./Calendar";
import { FieldPickerButton, type FieldPickerButtonProps } from "./FieldPickerButton";
import { PickerPanel } from "./PickerPanel";

type DateInputProps = FieldPickerButtonProps & {
  value: string;
  onValueChange: (value: string) => void;
  displayValue?: string;
  triggerClassName?: string;
  allowEmpty?: boolean;
  min?: string;
  max?: string;
  busyDates?: string[];
};

export const DateInput = forwardRef<HTMLButtonElement, DateInputProps>(
  ({ value, onValueChange, displayValue, triggerClassName, allowEmpty = false, min, max, busyDates, className, ...props }, ref) => {
    const [open, setOpen] = useState(false);
    const triggerRef = useRef<HTMLDivElement>(null);

    function pickDate(next: string) {
      if (next !== value) onValueChange(next);
      setOpen(false);
      triggerRef.current?.querySelector("button")?.focus({ preventScroll: true });
    }

    return (
      <div ref={triggerRef} className={cn("relative", className)}>
        <FieldPickerButton {...props} ref={ref} value={displayValue || value} placeholder={props.placeholder ?? "选择日期"}
          title="打开日历" aria-expanded={open} onClick={() => setOpen(!open)}
          className={cn(displayValue ? "min-h-9 text-sm" : "min-h-9", triggerClassName)}
          icon={<CalendarDays className="h-3.5 w-3.5" />} />
        <PickerPanel open={open} onOpenChange={setOpen} triggerRef={triggerRef} label="选择日期" className="w-[296px]">
          <Calendar value={value} min={min} max={max} busyDates={busyDates} onSelect={pickDate}
            onClear={allowEmpty ? () => pickDate("") : undefined} />
        </PickerPanel>
      </div>
    );
  },
);
DateInput.displayName = "DateInput";
