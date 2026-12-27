import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Task, TimeBlock, TimeBlockKind } from "../types";
import { Sparkles, X } from "lucide-react";
import { ErrorBoundary } from "./ui/ErrorBoundary";

const AgentSchedulerPanel = lazy(() =>
  import("./AgentSchedulerPanel").then((module) => ({ default: module.AgentSchedulerPanel })),
);

export function AgentLauncherButton({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const launcherButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(open);

  useLayoutEffect(() => {
    if (wasOpenRef.current && !open) {
      launcherButtonRef.current?.focus({ preventScroll: true });
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onOpenChange(false);
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [open, onOpenChange]);

  return (
    <div
        data-agent-launcher-root
        className="fixed bottom-5 right-5 z-[150]"
      >
        <button
          ref={launcherButtonRef}
          type="button"
          data-agent-launcher-button
          onClick={() => onOpenChange(!open)}
          aria-label={open ? "关闭日程 Agent" : "打开日程 Agent"}
          aria-expanded={open}
          aria-controls={open ? "agent-scheduler-panel" : undefined}
          title={open ? "关闭日程 Agent" : "打开日程 Agent"}
          className="relative flex h-12 w-12 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-[0_8px_30px_var(--shadow-drop-16)] outline-none transition-[transform,border-color,box-shadow] hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[0_12px_36px_var(--shadow-drop-20)] focus-visible:shadow-[0_0_0_3px_var(--ring-accent-18)]"
        >
          {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Sparkles className="h-5 w-5 text-accent" aria-hidden="true" />}
        </button>
      </div>
  );
}

/**
 * The place the Agent panel is rendered.
 *
 * The panel loads on demand: the module is only requested after the user has
 * asked for the Agent at least once. In wide windows the host sits inside
 * the right rail of the workspace, in narrow windows it floats above it.
 */
export function AgentPanelHost({
  tasks,
  onPreview,
  open,
  hidden,
  surface = "overlay",
  onOpenChange,
  resetKey,
  context,
}: {
  tasks: Task[];
  context?: { date: string; task?: Pick<Task, "id" | "title"> };
  onPreview: (task: Task, initial: {
    date?: string;
    duration?: number;
    windowStart?: string;
    windowEnd?: string;
    kind?: TimeBlockKind;
  }, options?: { createTask?: boolean; editBlock?: TimeBlock }) => void;
  open: boolean;
  /**
   * Whether the panel stays mounted while another pane is in front of it.
   *
   * The Agent and the task detail share one right rail. Switching the tab
   * keeps the conversation and the unsent draft alive, so the panel is
   * hidden instead of unmounted.
   */
  hidden?: boolean;
  surface?: "overlay" | "rail";
  onOpenChange: (open: boolean) => void;
  resetKey: number;
}) {
  const [panelRequested, setPanelRequested] = useState(false);

  // The panel only mounts after it has been asked for. The launcher button
  // does that itself, but a keyboard shortcut can open the panel directly,
  // so the request has to happen wherever `open` turns true.
  useEffect(() => {
    if (open) setPanelRequested(true);
  }, [open]);

  if (!panelRequested) return null;

  return (
    <Suspense
      fallback={open ? (
        <div style={hidden ? { display: "none" } : undefined}>
          <div
            id="agent-scheduler-panel"
            data-agent-panel-loading
            data-agent-surface={surface}
            role="status"
            aria-live="polite"
            className={
              surface === "rail"
                ? "flex h-full min-h-0 w-full items-center gap-2 bg-surface p-4 text-sm text-ink-muted"
                : "pointer-events-none fixed bottom-24 right-5 z-[125] flex w-[420px] max-w-[calc(100vw-40px)] items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-sm text-ink-muted shadow-[0_0_0_1px_var(--hairline-08),0_24px_80px_var(--shadow-drop-22)]"
            }
          >
            <Sparkles className="h-5 w-5 text-accent" />
            正在打开 Agent…
          </div>
        </div>
      ) : null}
    >
      <ErrorBoundary label="日程 Agent">
        <AgentSchedulerPanel
          open={open}
          hidden={hidden}
          surface={surface}
          onOpenChange={onOpenChange}
          tasks={tasks}
          onPreview={onPreview}
          resetKey={resetKey}
          context={context}
        />
      </ErrorBoundary>
    </Suspense>
  );
}
