import type { ReactNode } from "react";

export const scheduleDialogSize = "h-auto max-h-[calc(100dvh-72px)]";
export const durationChoice = "aria-pressed:bg-break-block aria-pressed:text-break-block-ink aria-pressed:font-semibold";

export function ScheduleActions({children, message}: {children: ReactNode; message?: string}) {
  return <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 pt-3 pb-5">
    {message && <p role="alert" className="max-h-16 min-w-0 flex-1 basis-36 overflow-y-auto break-words text-xs leading-5 text-danger">{message}</p>}
    {children}
  </footer>;
}
