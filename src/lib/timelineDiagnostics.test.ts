import { beforeEach, expect, test, vi } from "vitest";

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

test("records only while enabled and retains a bounded history across sessions", async () => {
  const first = await import("./timelineDiagnostics");
  first.recordTimelineDiagnostic("ignored");
  expect(first.timelineDiagnosticsMarkdown()).toBeNull();

  first.setTimelineDiagnosticsEnabled(true);
  for (let index = 0; index < 305; index++) {
    first.recordTimelineDiagnostic("drag.start", { index });
  }

  vi.resetModules();
  const reopened = await import("./timelineDiagnostics");
  expect(reopened.timelineDiagnosticsEnabled()).toBe(true);
  reopened.recordTimelineDiagnostic("session.open");
  reopened.setTimelineDiagnosticsEnabled(false);
  reopened.recordTimelineDiagnostic("ignored");

  const rows = reopened.timelineDiagnosticsMarkdown()!.split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
  expect(rows).toHaveLength(300);
  expect(rows[0].fields.index).toBe(7);
  const [reopenEntry, stopEntry] = rows.slice(-2);
  expect(reopenEntry.event).toBe("session.open");
  expect(stopEntry.event).toBe("recording.stop");
  expect(rows[0].session).not.toBe(reopenEntry.session);
});
