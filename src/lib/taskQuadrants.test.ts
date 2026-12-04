import { describe, expect, it } from "vitest";
import { quadrantForPriority, TASK_QUADRANTS } from "./taskQuadrants";

describe("task quadrants", () => {
  it("maps every stored priority to exactly one quadrant", () => {
    expect(quadrantForPriority(3).title).toBe("重要且紧急");
    expect(quadrantForPriority(2).title).toBe("重要但不紧急");
    expect(quadrantForPriority(1).title).toBe("紧急但不重要");
    expect(quadrantForPriority(0).title).toBe("不重要不紧急");
  });

  it("covers the four priorities without overlap", () => {
    expect(TASK_QUADRANTS.map((quadrant) => quadrant.priority)).toEqual([3, 2, 1, 0]);
    expect(new Set(TASK_QUADRANTS.map((quadrant) => quadrant.priority)).size).toBe(4);
  });

  it("falls back to the lowest quadrant for an unknown priority", () => {
    expect(quadrantForPriority(4).title).toBe("不重要不紧急");
    expect(quadrantForPriority(-1).title).toBe("不重要不紧急");
    expect(quadrantForPriority(Number.NaN).title).toBe("不重要不紧急");
  });
});
