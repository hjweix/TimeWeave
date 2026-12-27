import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { clipToDay } from "../lib/timeLandscape";
import { minutesOfDateTime, timeOfMinutes } from "../lib/time";

type Preview = { title: string; startAt: string; endAt: string };
const ReadDraft = createContext<Preview | null>(null);
const PublishDraft = createContext<(value: Preview | null) => void>(() => {});

// A display-only overlay. Drafts never enter the cached blocks or availability calculations.
export function SchedulePreviewProvider({children}: {children: ReactNode}) {
  const [draft, setDraft] = useState<Preview | null>(null);
  return <PublishDraft.Provider value={setDraft}>
    <ReadDraft.Provider value={draft}>{children}</ReadDraft.Provider>
  </PublishDraft.Provider>;
}

export function useSchedulePreview(active: boolean, title: string, startAt: string, endAt: string) {
  const publish = useContext(PublishDraft);
  useLayoutEffect(() => {
    if (!active || !startAt || !endAt || startAt >= endAt) return;
    publish({title, startAt, endAt});
    return () => publish(null);
  }, [active, title, startAt, endAt, publish]);
}

export function EditorPreview({date, scale}: {date: string; scale: number}) {
  const draft = useContext(ReadDraft);
  const part = draft && clipToDay(date, draft);
  if (!part) return null;
  return <DraftBlock start={minutesOfDateTime(part.startAt)} end={minutesOfDateTime(part.endAt)}
    title={part.title} scale={scale} />;
}

export function DraftBlock({start,end,title,scale,late=false,compact=false}: {
  start: number; end: number; title: string; scale: number; late?: boolean; compact?: boolean;
}) {
  const height = (end-start)*scale;
  return <div data-schedule-draft aria-hidden="true" style={{top:start*scale,height}}
    className="pointer-events-none absolute inset-x-1 z-30 overflow-hidden rounded-xl border border-dashed border-break bg-break-block px-3 text-break-block-ink">
    <div className="flex h-full flex-col justify-center" style={compact ? {width:"46%"} : undefined}>
      <span className="truncate text-sm font-semibold">{title || "新建日程"} · 草稿</span>
      {height >= 48 && <span className="text-xs tabular-nums">
        {timeOfMinutes(start)} – {late ? "超出当日" : timeOfMinutes(end)}
      </span>}
    </div>
  </div>;
}
