const ENABLED_KEY = "timeweave.timelineDiagnostics.enabled";
const ENTRIES_KEY = "timeweave.timelineDiagnostics.entries";
const ENTRY_LIMIT = 300;
const session = crypto.randomUUID();

type DiagnosticFields = Record<string, string | number | boolean | null>;
type DiagnosticEntry = { at: string; session: string; event: string; fields: DiagnosticFields };

export function timelineDiagnosticsEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === "true";
  } catch {
    return false;
  }
}

export function setTimelineDiagnosticsEnabled(enabled: boolean) {
  if (!enabled) recordTimelineDiagnostic("recording.stop");
  localStorage.setItem(ENABLED_KEY, String(enabled));
  if (enabled) recordTimelineDiagnostic("recording.start");
}

function readEntries(): DiagnosticEntry[] {
  const entries: unknown = JSON.parse(localStorage.getItem(ENTRIES_KEY) ?? "[]");
  return Array.isArray(entries) ? entries : [];
}

export function recordTimelineDiagnostic(event: string, fields: DiagnosticFields = {}) {
  if (!timelineDiagnosticsEnabled()) return;
  try {
    const entries = readEntries().slice(1 - ENTRY_LIMIT);
    entries.push({ at: new Date().toISOString(), session, event, fields });
    localStorage.setItem(ENTRIES_KEY, JSON.stringify(entries));
  } catch {
    // Diagnostics must never interrupt the interaction being observed.
  }
}

export function timelineDiagnosticsMarkdown(): string | null {
  const entries = readEntries();
  if (!entries.length) return null;
  return [
    "# TimeWeave 时间轴诊断日志",
    "",
    "格式版本 1 · 时间为 UTC",
    "",
    "```jsonl",
    ...entries.map((entry) => JSON.stringify(entry)),
    "```",
    "",
  ].join("\n");
}

export function timelinePointerSurface(target: EventTarget | null): string {
  if (!(target instanceof Element)) return "none";
  if (target.closest("[data-block-resize-handle]")) return "resize-handle";
  if (target.closest("[data-block-complete-toggle]")) return "complete-button";
  if (target.closest("[data-block-card]")) return "block-body";
  if (target.closest("[data-timeline-grid]")) return "grid";
  if (target.closest('[role="dialog"], [role="menu"], [data-radix-popper-content-wrapper]')) return "overlay";
  return "other";
}

export function observeTimelinePointers() {
  function observe(event: MouseEvent) {
    if (!timelineDiagnosticsEnabled()) return;
    const scroll = document.querySelector("[data-timeline-scroll]");
    if (!scroll) return;
    const rect = scroll.getBoundingClientRect();
    const withinTimeline = event.clientX >= rect.left && event.clientX < rect.right
      && event.clientY >= rect.top && event.clientY < rect.bottom;
    if (!withinTimeline && !(event.target instanceof Node && scroll.contains(event.target))) return;
    const stack = document.elementsFromPoint(event.clientX, event.clientY);
    const timelineHit = stack.find((element) => scroll.contains(element)) ?? null;
    recordTimelineDiagnostic(event.type, {
      target: timelinePointerSurface(event.target),
      hit: timelinePointerSurface(stack[0] ?? null),
      timelineHit: timelinePointerSurface(timelineHit),
      bodyPointerDisabled: getComputedStyle(document.body).pointerEvents === "none",
      pointerId: event instanceof PointerEvent ? event.pointerId : null,
      button: event.button,
      buttons: event.buttons,
    });
  }

  recordTimelineDiagnostic("session.open");
  for (const type of ["pointerdown", "pointerup", "pointercancel", "lostpointercapture", "click"] as const) {
    window.addEventListener(type, observe, true);
  }
}
