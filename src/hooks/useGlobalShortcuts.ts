import { useEffect, useRef } from "react";
import {
  findShortcut,
  normalizeChord,
  type ShortcutId,
} from "../lib/shortcuts";

const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="textbox"]';

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && Boolean(target.closest(EDITABLE_SELECTOR))
  );
}

/**
 * A modal dialog owns the keyboard while it is open.
 *
 * The shortcut sheet is the one exception: it has to stay dismissible with
 * the same key that opened it.
 */
function modalAllows(shortcutId: ShortcutId): boolean {
  const modals = document.querySelectorAll('[aria-modal="true"]');
  return Array.from(modals).every((modal) =>
    shortcutId === "shortcut-help" && Boolean(modal.querySelector("[data-shortcut-help]")),
  );
}

/**
 * Runs the application's keyboard shortcuts.
 *
 * The listener lives on the window so it works in every view, and it stays
 * out of the way while the user is typing: text fields, editable regions and
 * IME compositions are left alone.
 */
export function useGlobalShortcuts(
  activeScope: "timeline" | "other",
  handlers: Partial<Record<ShortcutId, () => void>>,
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      const chord = normalizeChord(event);
      if (!chord) return;
      const shortcut = findShortcut(chord, activeScope);
      if (!shortcut) return;
      if (!modalAllows(shortcut.id)) return;
      // Undo, the caret keys and a plain character belong to the focused
      // text field. Every other shortcut is an application command and keeps
      // working wherever the focus is.
      if (shortcut.textScoped && isEditableTarget(event.target)) return;
      const handler = handlersRef.current[shortcut.id];
      if (!handler) return;
      if (event.repeat && !shortcut.allowRepeat) return;

      event.preventDefault();
      handler();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeScope]);
}
