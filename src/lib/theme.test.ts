import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  THEME_STORAGE_KEY,
  applyTheme,
  initTheme,
  readThemePreference,
  resolveTheme,
  subscribeThemePreference,
  systemTheme,
  writeThemePreference,
} from "./theme";

type MediaListener = (event: MediaQueryListEvent) => void;

function installMatchMedia(initialDark: boolean) {
  const listeners = new Set<MediaListener>();
  let dark = initialDark;
  const list = {
    get matches() {
      return dark;
    },
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_type: string, listener: MediaListener) => listeners.add(listener),
    removeEventListener: (_type: string, listener: MediaListener) => listeners.delete(listener),
  };
  const original = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    value: vi.fn(() => list),
    configurable: true,
    writable: true,
  });
  return {
    setDark(next: boolean) {
      dark = next;
      for (const listener of [...listeners]) listener({ matches: next } as MediaQueryListEvent);
    },
    listenerCount: () => listeners.size,
    restore() {
      Object.defineProperty(window, "matchMedia", {
        value: original,
        configurable: true,
        writable: true,
      });
    },
  };
}

describe("theme preference", () => {
  let media: ReturnType<typeof installMatchMedia>;

  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.themePreference;
    document.documentElement.style.colorScheme = "";
    media = installMatchMedia(false);
  });

  afterEach(() => {
    media.restore();
    vi.restoreAllMocks();
  });

  it("defaults to following the system appearance", () => {
    expect(readThemePreference()).toBe("system");
    expect(initTheme()).toBe("system");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.themePreference).toBe("system");
  });

  it("falls back to the system for an unknown stored value", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    expect(readThemePreference()).toBe("system");
  });

  it("resolves the system preference from the media query", () => {
    media.setDark(true);
    expect(systemTheme()).toBe("dark");
    expect(resolveTheme("system")).toBe("dark");
    expect(resolveTheme("light")).toBe("light");
    expect(resolveTheme("dark")).toBe("dark");
  });

  it("applies an explicit preference without consulting the system", () => {
    media.setDark(true);
    expect(applyTheme("light")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("persists a written preference and applies it immediately", () => {
    expect(writeThemePreference("dark")).toBeUndefined();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themePreference).toBe("dark");
    expect(readThemePreference()).toBe("dark");
  });

  it("re-applies and notifies when the system appearance changes", () => {
    writeThemePreference("system");
    const listener = vi.fn();
    const unsubscribe = subscribeThemePreference(listener);

    media.setDark(true);

    expect(listener).toHaveBeenCalledWith("system");
    expect(document.documentElement.dataset.theme).toBe("dark");
    unsubscribe();
    expect(media.listenerCount()).toBe(0);
  });

  it("notifies when another window writes the preference", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeThemePreference(listener);

    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    window.dispatchEvent(
      new StorageEvent("storage", { key: THEME_STORAGE_KEY, newValue: "dark" }),
    );

    expect(listener).toHaveBeenCalledWith("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    unsubscribe();
  });

  it("keeps an explicit preference when the system appearance changes", () => {
    writeThemePreference("light");
    const listener = vi.fn();
    const unsubscribe = subscribeThemePreference(listener);

    media.setDark(true);

    expect(document.documentElement.dataset.theme).toBe("light");
    unsubscribe();
  });
});
