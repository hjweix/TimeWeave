import { beforeEach, expect, test } from "vitest";
import {
  clearRecentTasks,
  clearSearchHistory,
  recentTasks,
  rememberRecentTask,
  rememberSearch,
  searchHistory,
} from "./searchHistory";

beforeEach(() => {
  window.localStorage.clear();
});

test("keeps the newest keywords first and drops duplicates", () => {
  rememberSearch(" 日报 ");
  rememberSearch("周报");
  rememberSearch("日报");
  expect(searchHistory()).toEqual(["日报", "周报"]);
});

test("clears the stored keywords", () => {
  rememberSearch("日报");
  clearSearchHistory();
  expect(searchHistory()).toEqual([]);
});

test("keeps the newest task first and removes the repeated entry", () => {
  rememberRecentTask({ id: "t1", title: "写周报" });
  rememberRecentTask({ id: "t2", title: "看日报" });
  rememberRecentTask({ id: "t1", title: "写周报" });
  expect(recentTasks()).toEqual([
    { id: "t1", title: "写周报" },
    { id: "t2", title: "看日报" },
  ]);
  clearRecentTasks();
  expect(recentTasks()).toEqual([]);
});
