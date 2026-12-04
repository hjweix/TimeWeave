/**
 * Vitest setup.
 *
 * Node 26 exposes a native `localStorage` global that is unavailable unless
 * the process is started with `--localstorage-file`. Because it is defined
 * on `globalThis` before the jsdom environment populates its own globals, it
 * shadows jsdom's `localStorage` and every read throws. The mock and the
 * persistence helpers rely on `localStorage`, so the test environment needs
 * a working one.
 */

class MemoryStorage implements Storage {
  private entries = new Map<string, string>();

  get length(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  getItem(key: string): string | null {
    return this.entries.has(String(key)) ? this.entries.get(String(key))! : null;
  }

  key(index: number): string | null {
    return [...this.entries.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.entries.delete(String(key));
  }

  setItem(key: string, value: string): void {
    this.entries.set(String(key), String(value));
  }
}

function usable(storage: unknown): boolean {
  if (!storage || typeof (storage as Storage).getItem !== "function") return false;
  try {
    (storage as Storage).getItem("__timeweave_probe__");
    return true;
  } catch {
    return false;
  }
}

if (!usable((globalThis as { localStorage?: Storage }).localStorage)) {
  const storage = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  if (typeof window !== "undefined" && !usable((window as { localStorage?: Storage }).localStorage)) {
    Object.defineProperty(window, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
  }
}
