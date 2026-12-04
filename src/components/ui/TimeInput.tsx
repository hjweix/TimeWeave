import { Clock3 } from "lucide-react";
import { forwardRef, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { TimePickerPanel } from "./TimePickerPanel";
import { FieldPickerButton, type FieldPickerButtonProps } from "./FieldPickerButton";
import { PickerPanel } from "./PickerPanel";

type TimeInputProps = FieldPickerButtonProps & {
  value: string;
  onValueChange: (value: string) => void;
  min?: string;
  max?: string;
};

export const TimeInput = forwardRef<HTMLButtonElement, TimeInputProps>(
  ({ value, onValueChange, min, max, className, ...props }, ref) => {
    const [open, setOpen] = useState(false);
    const triggerRef = useRef<HTMLDivElement>(null);

    return (
      <div ref={triggerRef} className={cn("relative", className)}>
        <FieldPickerButton {...props} ref={ref} value={value} placeholder={props.placeholder ?? "选择时间"}
          title="打开时间选择" aria-expanded={open} onClick={() => setOpen(!open)}
          icon={<Clock3 className="h-3.5 w-3.5" />} />
        <PickerPanel open={open} onOpenChange={setOpen} triggerRef={triggerRef} label="选择时间" className="w-[190px] p-2">
          <TimePickerPanel value={value} min={min} max={max} onSelect={(next) => {
            if (next !== value) onValueChange(next);
            setOpen(false);
            triggerRef.current?.querySelector("button")?.focus({ preventScroll: true });
          }} />
        </PickerPanel>
      </div>
    );
  },
);
TimeInput.displayName = "TimeInput";
