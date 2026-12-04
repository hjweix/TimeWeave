import { describe, expect, it } from "vitest";
import {
  iconTransition,
  iconVariants,
  itemVariants,
  MOTION_DURATION,
  panelVariants,
} from "./motion";

describe("motion language", () => {
  it("keeps exits quieter and faster than enters", () => {
    expect(MOTION_DURATION.exit).toBeLessThan(MOTION_DURATION.enter);
    expect(itemVariants.hidden).toMatchObject({ opacity: 0, y: 6 });
    expect(itemVariants.exit).toMatchObject({ opacity: 0, y: -4 });
    expect(panelVariants.hidden).toMatchObject({ scale: 0.985 });
  });

  it("uses the exact contextual icon transition without bounce", () => {
    expect(iconVariants.hidden).toMatchObject({ opacity: 0, scale: 0.25, filter: "blur(4px)" });
    expect(iconVariants.visible).toMatchObject({ opacity: 1, scale: 1, filter: "blur(0px)" });
    expect(iconTransition).toMatchObject({ type: "spring", duration: 0.3, bounce: 0 });
  });
});

