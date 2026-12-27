import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";
import { MotionPanel, Presence } from "./MotionPresence";

export function PickerPanel({
  open,
  onOpenChange,
  children,
  className,
  triggerRef,
  label,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  className?: string;
  triggerRef: React.RefObject<HTMLElement | null>;
  label?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const hasFocused = useRef(false);

  useLayoutEffect(() => {
    if (!open) {
      hasFocused.current = false;
      return;
    }
    if (!label || !position || hasFocused.current || !panelRef.current) return;
    const panel = panelRef.current;
    const target = panel.querySelector<HTMLElement>(
      '[data-picker-focus], [role="tab"][aria-selected="true"], [role="option"][aria-selected="true"]:not(:disabled), [data-selected="true"] button:not(:disabled)',
    ) ?? panel.querySelector<HTMLElement>("button:not(:disabled)");
    hasFocused.current = true;
    target?.focus({ preventScroll: true });
  }, [open, label, position, container]);

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    if (!trigger) return;
    const dialog = trigger.closest("[role='dialog'][aria-modal='true']");
    wrapperRef.current = dialog
      ? (dialog as HTMLElement)
      : null;
    setContainer(wrapperRef.current ?? document.body);
    const observer = new ResizeObserver(measure);
    observer.observe(trigger);
    if (panelRef.current) observer.observe(panelRef.current);
    const frame = requestAnimationFrame(measure);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [open, container, triggerRef]);

  useEffect(() => {
    if (!open) return;
    measure();
    // Safari (WebKit) does not focus a `<button>` on click. After a pointer
    // press the focus may move to the nearest focusable ancestor (such as the
    // surrounding dialog) even though the click is still inside the panel.
    // Focus moves caused by a pointer press must not dismiss the panel, so the
    // focus handler only reacts to keyboard-driven focus changes.
    let lastPointerDown = Number.NEGATIVE_INFINITY;
    function handlePointerDown(event: PointerEvent) {
      lastPointerDown = performance.now();
      if (panelRef.current && !panelRef.current.contains(event.target as Node) &&
        !(label && triggerRef.current?.contains(event.target as Node))) {
        onOpenChange(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
        if (label) triggerRef.current?.querySelector("button")?.focus({ preventScroll: true });
      }
    }
    function handleFocusIn(event: FocusEvent) {
      const target = event.target as Node;
      if (performance.now() - lastPointerDown < 500) return;
      if (target === document.body || target === document.documentElement) return;
      if (panelRef.current && !panelRef.current.contains(target) && !triggerRef.current?.contains(target)) {
        onOpenChange(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleEscape, true);
    if (label) document.addEventListener("focusin", handleFocusIn);
    window.addEventListener("resize", measure);
    document.addEventListener("scroll", measure, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleEscape, true);
      if (label) document.removeEventListener("focusin", handleFocusIn);
      window.removeEventListener("resize", measure);
      document.removeEventListener("scroll", measure, true);
    };
  }, [open, onOpenChange, label, triggerRef]);

  function measure() {
    const host = triggerRef.current;
    const panel = panelRef.current;
    if (!host || !panel) return;
    const hostRect = host.getBoundingClientRect();
    const wrapperRect = wrapperRef.current?.getBoundingClientRect();
    const height = panel.scrollHeight || panel.offsetHeight || 300;
    const width = panel.offsetWidth || 280;
    const topBound = 12;
    const bottomBound = window.innerHeight - 12;
    const aboveSpace = Math.max(0, hostRect.top - topBound - 8);
    const belowSpace = Math.max(0, bottomBound - hostRect.bottom - 8);
    const above = belowSpace < height && aboveSpace > belowSpace;
    const available = above ? aboveSpace : belowSpace;
    const displayedHeight = Math.min(height, available);
    setMaxHeight(available);
    if (wrapperRect) {
      setPosition({
        left: Math.max(0, Math.min(hostRect.left - wrapperRect.left, wrapperRect.width - width)),
        top: above ? hostRect.top - wrapperRect.top - displayedHeight - 8 : hostRect.bottom - wrapperRect.top + 8,
      });
    } else {
      setPosition({
        left: Math.max(12, Math.min(hostRect.left, window.innerWidth - 12 - width)),
        top: above ? hostRect.top - displayedHeight - 8 : hostRect.bottom + 8,
      });
    }
  }

  return (
    createPortal(
      <Presence>
        {open && (
          <MotionPanel
            key="picker-panel"
            ref={panelRef}
            data-picker-panel
            role={label ? "dialog" : undefined}
            aria-label={label}
            onPointerDown={(event) => event.stopPropagation()}
            style={
              position
                ? {
                    left: position.left,
                    top: position.top,
                    position: "absolute",
                    maxHeight,
                    visibility: "visible",
                  }
                : { visibility: "hidden" }
            }
            className={cn(
              "pointer-events-auto z-[200] flex max-h-[70vh] flex-col overflow-y-auto rounded-2xl bg-surface p-3 text-ink shadow-[0_0_0_1px_var(--hairline-08),0_20px_54px_var(--shadow-drop-18)] outline-none",
              className,
            )}
          >
            {children}
          </MotionPanel>
        )}
      </Presence>,
      container ?? document.body,
    )
  );
}
