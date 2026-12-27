import { CalendarClock } from "lucide-react";
import { forwardRef, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { Calendar } from "./Calendar";
import { TimePickerPanel } from "./TimePickerPanel";
import { FieldPickerButton, type FieldPickerButtonProps } from "./FieldPickerButton";
import { PickerPanel } from "./PickerPanel";
import { toDateStr } from "../../lib/time";

type DateTimeInputProps = FieldPickerButtonProps & {
  value: string;
  onValueChange: (value: string) => void;
  allowEmpty?: boolean;
};

export const DateTimeInput = forwardRef<HTMLButtonElement, DateTimeInputProps>(
  ({ value, onValueChange, allowEmpty = true, className, ...props }, ref) => {
    const [open, setOpen] = useState(false);
    const [panel, setPanel] = useState<"date" | "time">("date");
    const [date, setDate] = useState("");
    const triggerRef = useRef<HTMLDivElement>(null);
    const timeTabRef = useRef<HTMLButtonElement>(null);
    const time = value.split("T")[1]?.slice(0, 5) || "09:00";

    function commit(next: string) {
      if (next !== value) onValueChange(next);
      setOpen(false);
      triggerRef.current?.querySelector("button")?.focus({ preventScroll: true });
    }

    return (
      <div ref={triggerRef} className={cn("relative", className)}>
        <FieldPickerButton {...props} ref={ref} value={value.replace("T", " ")}
          placeholder={props.placeholder ?? "选择日期和时间"} className="min-h-10"
          title="打开日期时间选择" aria-expanded={open} onClick={() => {
            if (!open) {
              const currentDate = value.split("T")[0];
              setDate(currentDate);
              setPanel(currentDate ? "time" : "date");
            }
            setOpen(!open);
          }} icon={<CalendarClock className="h-3.5 w-3.5" />} />
        <PickerPanel open={open} onOpenChange={setOpen} triggerRef={triggerRef}
          label="选择日期和时间" className="w-[300px]">
          <div className="mb-2 flex border-b border-line pb-2" role="tablist" aria-label="选择日期或时间">
            <button type="button" role="tab" aria-selected={panel === "date"} onClick={() => setPanel("date")} className={cn("flex-1 rounded-md py-2 text-sm", panel === "date" ? "bg-break-block text-break-block-ink" : "text-ink-muted")}>{date || "选择日期"}</button>
            <button ref={timeTabRef} type="button" role="tab" aria-selected={panel === "time"} onClick={() => setPanel("time")} className={cn("flex-1 rounded-md py-2 text-sm", panel === "time" ? "bg-break-block text-break-block-ink" : "text-ink-muted")}>{time}</button>
          </div>
          {panel === "date" ? (
            <Calendar value={date} onSelect={(nextDate) => {
              setDate(nextDate);
              setPanel("time");
              timeTabRef.current?.focus({ preventScroll: true });
            }} onClear={allowEmpty ? () => commit("") : undefined} />
          ) : (
            <div className="shrink-0">
            {date && date !== value.split("T")[0] && <button type="button" className="mb-2 h-9 w-full rounded-lg bg-break-block text-xs text-break-block-ink"
              onClick={()=>commit(date+"T"+time)}>保留原时间 {time}</button>}
            <TimePickerPanel value={time} onSelect={(nextTime) =>
              commit(`${date || toDateStr(new Date())}T${nextTime}`)
            } />
            </div>
          )}
        </PickerPanel>
      </div>
    );
  },
);
DateTimeInput.displayName = "DateTimeInput";
