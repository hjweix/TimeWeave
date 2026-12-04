import { useEffect, useRef } from "react";

export const MIN_INSPECTOR_WIDTH = 260;
export const MAX_INSPECTOR_WIDTH = 560;
export const DEFAULT_INSPECTOR_WIDTH = 320;

export function clampInspectorWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_INSPECTOR_WIDTH;
  return Math.min(MAX_INSPECTOR_WIDTH, Math.max(MIN_INSPECTOR_WIDTH, Math.round(width)));
}

export function InspectorResizeHandle({
  width,
  onWidthChange,
}: {
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const dragging = useRef(false);

  useEffect(() => {
    function move(event: PointerEvent) {
      if (!dragging.current) return;
      onWidthChange(clampInspectorWidth(window.innerWidth - event.clientX));
    }
    function stop() {
      if (!dragging.current) return;
      dragging.current = false;
      document.body.style.removeProperty("user-select");
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, [onWidthChange]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="调整任务详情面板宽度"
      aria-valuenow={width}
      aria-valuemin={MIN_INSPECTOR_WIDTH}
      aria-valuemax={MAX_INSPECTOR_WIDTH}
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault();
        dragging.current = true;
        document.body.style.userSelect = "none";
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          onWidthChange(clampInspectorWidth(width + 16));
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          onWidthChange(clampInspectorWidth(width - 16));
        }
      }}
      className="absolute -left-1 top-0 z-10 h-full w-2 cursor-col-resize touch-none before:absolute before:inset-y-0 before:left-1 before:w-px before:bg-transparent before:transition-colors hover:before:bg-accent/60 focus-visible:before:bg-accent focus-visible:outline-none"
    />
  );
}
