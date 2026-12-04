import { SHORTCUTS, formatChord, type ShortcutGroup } from "../lib/shortcuts";
import { cn } from "../lib/cn";
import { Dialog, DialogDescription, DialogTitle } from "./ui/Dialog";

const GROUPS: ShortcutGroup[] = ["通用", "时间轴", "视图"];

/**
 * The shortcut list.
 *
 * The shortcut sheet and the settings panel both render this, so the two
 * can never describe different key bindings.
 */
export function ShortcutList({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {GROUPS.map((group) => {
        const items = SHORTCUTS.filter((shortcut) => shortcut.group === group);
        if (items.length === 0) return null;
        return (
          <div key={group} className="flex flex-col gap-1.5">
            <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-faint">
              {group}
            </div>
            <div className="flex flex-col gap-px overflow-hidden rounded-xl border border-line bg-bg">
              {items.map((shortcut) => (
                <div
                  key={shortcut.id}
                  className="flex items-center justify-between gap-4 bg-surface px-3 py-2"
                >
                  <span className="text-xs text-ink">{shortcut.label}</span>
                  <kbd className="shrink-0 rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                    {formatChord(shortcut.chord)}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The shortcut sheet.
 *
 * `?` opens it from any view. The `data-shortcut-help` marker is what lets
 * the global listener keep working while the sheet is open, so the same key
 * that opened it can close it again.
 */
export function ShortcutHelp({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      className="h-auto max-h-[min(640px,calc(100dvh-48px))] w-[min(460px,calc(100vw-32px))]"
    >
      <div
        data-shortcut-help
        className="flex max-h-[calc(100dvh-96px)] flex-col gap-4 overflow-y-auto p-5"
      >
        <div>
          <DialogTitle className="text-base font-semibold text-ink">
            键盘快捷键
          </DialogTitle>
          <DialogDescription className="mt-1 text-xs leading-relaxed text-ink-faint">
            时间轴与视图快捷键只在日程视图生效。文本撤销和光标移动保留给编辑器；输入法组字期间快捷键暂停。
          </DialogDescription>
        </div>
        <ShortcutList />
      </div>
    </Dialog>
  );
}
