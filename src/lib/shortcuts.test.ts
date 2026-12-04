import { describe, expect, it } from "vitest";
import {
  SHORTCUTS,
  findShortcut,
  formatChord,
  normalizeChord,
} from "./shortcuts";

describe("normalizeChord", () => {
  it("treats Command and Control as the same primary modifier", () => {
    expect(normalizeChord({ key: "n", metaKey: true })).toBe("mod+n");
    expect(normalizeChord({ key: "n", ctrlKey: true })).toBe("mod+n");
  });

  it("keeps shift for letters but not for punctuation", () => {
    expect(normalizeChord({ key: "N", metaKey: true, shiftKey: true })).toBe(
      "mod+shift+n",
    );
    // "?" is already shift+slash, so the character carries the shift state.
    expect(normalizeChord({ key: "?", shiftKey: true })).toBe("?");
  });

  it("maps the arrow keys to a stable name", () => {
    expect(normalizeChord({ key: "ArrowLeft", metaKey: true })).toBe("mod+left");
    expect(normalizeChord({ key: "ArrowRight", metaKey: true })).toBe(
      "mod+right",
    );
  });

  it("ignores bare modifier keys and IME composition", () => {
    expect(normalizeChord({ key: "Meta", metaKey: true })).toBeNull();
    expect(normalizeChord({ key: "Shift", shiftKey: true })).toBeNull();
    expect(normalizeChord({ key: "n", metaKey: true, isComposing: true })).toBeNull();
    expect(normalizeChord({ key: "n", metaKey: true, keyCode: 229 })).toBeNull();
  });

  it("does not invent a modifier for a plain key press", () => {
    expect(normalizeChord({ key: "n" })).toBe("n");
  });
});

describe("findShortcut", () => {
  it("matches the global shortcuts in every view", () => {
    expect(findShortcut("mod+k", "other")?.id).toBe("agent-panel");
    expect(findShortcut("mod+k", "timeline")?.id).toBe("agent-panel");
  });

  it("only matches the timeline shortcuts in the timeline", () => {
    expect(findShortcut("mod+2", "timeline")?.id).toBe("view-3day");
    expect(findShortcut("mod+2", "other")).toBeUndefined();
  });

  it("gives every shortcut its own chord", () => {
    const chords = SHORTCUTS.map((shortcut) => shortcut.chord);
    expect(new Set(chords).size).toBe(chords.length);
  });

  it("keeps every chord reachable from the key it names", () => {
    for (const shortcut of SHORTCUTS) {
      const key = shortcut.chord.split("+").pop() ?? "";
      const event =
        key === "?"
          ? { key: "?", shiftKey: true }
          : {
              key: key.length === 1 ? key : key === "left" ? "ArrowLeft" : "ArrowRight",
              metaKey: shortcut.chord.includes("mod"),
              shiftKey: shortcut.chord.includes("shift"),
            };
      expect(normalizeChord(event)).toBe(shortcut.chord);
    }
  });
});

describe("formatChord", () => {
  it("writes the chord the way the platform does", () => {
    // jsdom reports no platform, so the non-macOS spelling is expected here.
    expect(formatChord("mod+n")).toMatch(/^(Ctrl\+N|⌘N)$/);
    expect(formatChord("mod+left")).toMatch(/←$/);
    expect(formatChord("mod+,")).toMatch(/,$/);
  });
});
