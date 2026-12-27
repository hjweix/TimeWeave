/**
 * The application's keyboard shortcuts.
 *
 * One registry drives the matcher, the help sheet, the settings panel and
 * the tooltip hints, so a shortcut can never be documented in one place and
 * implemented in another.
 *
 * `mod` is the primary modifier: Command on macOS, Control elsewhere. Both
 * are accepted so the same shortcut works in the browser regression suite.
 *
 * The chords were chosen against the menu Tauri installs on macOS. That
 * default menu only owns About/Quit (application menu), Close Window
 * (File), Undo/Redo/Cut/Copy/Paste/Select All (Edit), Fullscreen (View) and
 * Minimize/Zoom/Close (Window). It has no New, Preferences, Save or Print
 * item, so `mod+n`, `mod+t`, `mod+,`, `mod+1`..`mod+4` and the arrow chords
 * are free. `mod+w` and `mod+q` are deliberately unused because the menu
 * owns them.
 */

export type ShortcutId =
  | "new-task"
  | "search"
  | "command-palette"
  | "agent-panel"
  | "toggle-settings"
  | "undo"
  | "shortcut-help"
  | "today"
  | "previous-period"
  | "next-period"
  | "view-day"
  | "view-3day"
  | "view-week"
  | "view-month";

/** Which views a shortcut belongs to. */
export type ShortcutScope = "global" | "timeline";

export type ShortcutGroup = "通用" | "时间轴" | "视图";

export interface ShortcutDefinition {
  id: ShortcutId;
  /** What the shortcut does, in the user's language. */
  label: string;
  group: ShortcutGroup;
  /** Canonical chord, for example `mod+n`. */
  chord: string;
  scope: ShortcutScope;
  /**
   * Whether the shortcut belongs to text editing rather than to the
   * application.
   *
   * macOS routes `⌘Z`, `⌘←` and `⌘→` to the focused text field, and a
   * character such as `?` is simply typed. Those chords must reach the
   * field. Everything else is an application command and keeps working
   * wherever the focus is — the Agent panel focuses its input as soon as it
   * opens, and `⌘K` still has to close it.
   */
  textScoped?: boolean;
  /** Whether holding the key down may repeat the action. */
  allowRepeat?: boolean;
}

export const SHORTCUTS: ShortcutDefinition[] = [
  { id: "new-task", label: "新建任务（仅日程视图）", group: "通用", chord: "mod+n", scope: "timeline" },
  { id: "search", label: "搜索任务或日程", group: "通用", chord: "mod+f", scope: "timeline" },
  { id: "command-palette", label: "打开命令面板", group: "通用", chord: "mod+shift+p", scope: "timeline" },
  { id: "agent-panel", label: "打开 / 关闭日程 Agent", group: "通用", chord: "mod+k", scope: "global" },
  { id: "toggle-settings", label: "打开设置 / 返回日程", group: "通用", chord: "mod+,", scope: "global" },
  { id: "undo", label: "撤销上次操作", group: "通用", chord: "mod+z", scope: "global", textScoped: true },
  { id: "shortcut-help", label: "显示快捷键一览", group: "通用", chord: "?", scope: "global", textScoped: true },
  { id: "today", label: "回到今天", group: "时间轴", chord: "mod+t", scope: "timeline" },
  { id: "previous-period", label: "上一个时间段", group: "时间轴", chord: "mod+left", scope: "timeline", textScoped: true, allowRepeat: true },
  { id: "next-period", label: "下一个时间段", group: "时间轴", chord: "mod+right", scope: "timeline", textScoped: true, allowRepeat: true },
  { id: "view-day", label: "日视图", group: "视图", chord: "mod+1", scope: "timeline" },
  { id: "view-3day", label: "3 日视图", group: "视图", chord: "mod+2", scope: "timeline" },
  { id: "view-week", label: "周视图", group: "视图", chord: "mod+3", scope: "timeline" },
  { id: "view-month", label: "月视图", group: "视图", chord: "mod+4", scope: "timeline" },
];

const KEY_ALIASES: Record<string, string> = {
  arrowleft: "left",
  arrowright: "right",
  arrowup: "up",
  arrowdown: "down",
  escape: "escape",
  esc: "escape",
};

const MODIFIER_KEYS = new Set([
  "Meta",
  "Control",
  "Shift",
  "Alt",
  "CapsLock",
  "Dead",
  "Process",
]);

const KEY_LABELS: Record<string, string> = {
  left: "←",
  right: "→",
  up: "↑",
  down: "↓",
  escape: "esc",
  space: "空格",
};

export interface ShortcutKeyEvent {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

/**
 * Turns a keyboard event into the canonical chord the registry stores.
 *
 * Returns `null` for events that cannot address a shortcut: a bare modifier
 * key, or a key press that is part of an IME composition.
 */
export function normalizeChord(event: ShortcutKeyEvent): string | null {
  if (event.isComposing || event.keyCode === 229) return null;
  const key = event.key;
  if (!key || MODIFIER_KEYS.has(key)) return null;

  const isLetter = /^[a-zA-Z]$/.test(key);
  const isPrintable = key.length === 1;
  const parts: string[] = [];

  if (event.metaKey || event.ctrlKey) parts.push("mod");
  // A printable character that is not a letter already carries the shift
  // state ("?" is shift+slash), so only letters keep an explicit shift flag.
  if (event.shiftKey && (!isPrintable || isLetter)) parts.push("shift");
  if (event.altKey) parts.push("alt");

  if (isPrintable) {
    parts.push(isLetter ? key.toLowerCase() : key === " " ? "space" : key);
  } else {
    parts.push(KEY_ALIASES[key.toLowerCase()] ?? key.toLowerCase());
  }

  return parts.join("+");
}

/**
 * Finds the shortcut a chord belongs to.
 *
 * `activeScope` is the scope of the view the user is looking at. The
 * timeline activates the timeline shortcuts on top of the global ones; every
 * other view only activates the global ones.
 */
export function findShortcut(
  chord: string,
  activeScope: "timeline" | "other",
): ShortcutDefinition | undefined {
  return SHORTCUTS.find(
    (shortcut) =>
      shortcut.chord === chord &&
      (shortcut.scope === "global" ||
        (shortcut.scope === "timeline" && activeScope === "timeline")),
  );
}

/** Whether the app runs on macOS, where the primary modifier is Command. */
export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || "";
  if (platform) return /mac|iphone|ipad|ipod/i.test(platform);
  return /mac/i.test(navigator.userAgent || "");
}

const DISPLAY_ORDER = ["shift", "alt", "mod"];

/**
 * Renders a chord the way the platform writes it: `⌘⇧N` on macOS and
 * `Ctrl+Shift+N` everywhere else.
 */
export function formatChord(chord: string): string {
  const mac = isMacPlatform();
  const parts = chord.split("+");
  const key = parts.pop() ?? "";
  const modifiers = [...parts].sort(
    (a, b) => DISPLAY_ORDER.indexOf(a) - DISPLAY_ORDER.indexOf(b),
  );
  const rendered = modifiers.map((modifier) => {
    if (modifier === "mod") return mac ? "⌘" : "Ctrl";
    if (modifier === "shift") return mac ? "⇧" : "Shift";
    if (modifier === "alt") return mac ? "⌥" : "Alt";
    return modifier;
  });
  const keyLabel =
    key.length === 1 ? key.toUpperCase() : KEY_LABELS[key] ?? key;
  return mac
    ? [...rendered, keyLabel].join("")
    : [...rendered, keyLabel].join("+");
}
