const HISTORY_KEY = "timeweave.searchHistory";
const RECENT_KEY = "timeweave.recentTasks";
const HISTORY_LIMIT = 8;
const RECENT_LIMIT = 6;

function readList(key: string): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  } catch {
    return [];
  }
}

function writeList(key: string, values: string[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // A full or unavailable storage must not break the search dialog.
  }
}

function writeValueList(key: string, values: unknown[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // A full or unavailable storage must not break the search dialog.
  }
}

export function searchHistory(): string[] {
  return readList(HISTORY_KEY);
}

export function rememberSearch(keyword: string) {
  const value = keyword.trim();
  if (!value) return;
  writeList(HISTORY_KEY, [value, ...readList(HISTORY_KEY).filter((item) => item !== value)].slice(0, HISTORY_LIMIT));
}

export function clearSearchHistory() {
  writeList(HISTORY_KEY, []);
}

export interface RecentTask {
  id: string;
  title: string;
}

export function recentTasks(): RecentTask[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RecentTask => !!item && typeof item.id === "string" && typeof item.title === "string")
      .slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

export function rememberRecentTask(task: RecentTask) {
  writeValueList(RECENT_KEY, [
    task,
    ...recentTasks().filter((item) => item.id !== task.id),
  ].slice(0, RECENT_LIMIT));
}

export function clearRecentTasks() {
  writeValueList(RECENT_KEY, []);
}
