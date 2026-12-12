import { useCallback, useEffect, useState } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "timeweave.theme";
const THEME_CHANNEL = "timeweave-theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const PREFERENCES: readonly ThemePreference[] = ["light", "dark", "system"];

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && (PREFERENCES as readonly string[]).includes(value);
}

/** Reads the stored preference, falling back to `system` for a first run. */
export function readThemePreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

export function systemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  try {
    return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === "system" ? systemTheme() : preference;
}

/**
 * Publishes the resolved appearance on the document element. The stylesheet
 * keys the dark palette off `data-theme`, and `color-scheme` keeps native
 * scrollbars, form controls and selection colors in the same appearance.
 */
export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.themePreference = preference;
    root.style.colorScheme = resolved;
  }
  return resolved;
}

/** Applies the stored preference before the first render to avoid a flash. */
export function initTheme(): ThemePreference {
  const preference = readThemePreference();
  applyTheme(preference);
  return preference;
}

let themeSyncStarted = false;

/**
 * Keeps `data-theme` correct in windows that never render a themed control,
 * such as the menu-bar window. React consumers subscribe through
 * `useThemePreference`; this one only has to keep the document in sync.
 */
export function startThemeSync(): void {
  if (themeSyncStarted || typeof window === "undefined") return;
  themeSyncStarted = true;
  subscribeThemePreference(() => {});
}

function broadcast(preference: ThemePreference): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(THEME_CHANNEL);
    channel.postMessage(preference);
    channel.close();
  } catch {
    // A window that cannot open a channel still applies its own change.
  }
}

/** Persists the preference, applies it here and notifies the other windows. */
export function writeThemePreference(preference: ThemePreference): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // Private modes can refuse writes; the appearance still applies.
    }
  }
  applyTheme(preference);
  broadcast(preference);
}

/**
 * Subscribes to every source that can change the appearance: another window
 * writing the preference, and the system appearance while the preference is
 * `system`.
 */
export function subscribeThemePreference(
  listener: (preference: ThemePreference) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const notify = () => {
    const preference = readThemePreference();
    applyTheme(preference);
    listener(preference);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_STORAGE_KEY) notify();
  };
  window.addEventListener("storage", onStorage);

  const media =
    typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : null;
  media?.addEventListener?.("change", notify);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(THEME_CHANNEL);
      channel.onmessage = (event) => {
        if (isThemePreference(event.data)) {
          applyTheme(event.data);
          listener(event.data);
        }
      };
    } catch {
      channel = null;
    }
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    media?.removeEventListener?.("change", notify);
    channel?.close();
  };
}

export function useThemePreference(): {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
} {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    readThemePreference(),
  );
  const [resolved, setResolved] = useState<ResolvedTheme>(() =>
    resolveTheme(readThemePreference()),
  );

  useEffect(
    () =>
      subscribeThemePreference((next) => {
        setPreferenceState(next);
        setResolved(resolveTheme(next));
      }),
    [],
  );

  const setPreference = useCallback((next: ThemePreference) => {
    writeThemePreference(next);
    setPreferenceState(next);
    setResolved(resolveTheme(next));
  }, []);

  return { preference, resolved, setPreference };
}
