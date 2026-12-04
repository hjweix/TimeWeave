import type { Transition, Variants } from "motion/react";

export const MOTION_DURATION = {
  enter: 0.2,
  panel: 0.22,
  exit: 0.14,
  layout: 0.18,
} as const;

export const MOTION_EASE = [0.2, 0, 0, 1] as [number, number, number, number];
export const MOTION_EASE_IN = [0.4, 0, 1, 1] as [number, number, number, number];

export const layoutTransition: Transition = {
  type: "spring",
  duration: 0.3,
  bounce: 0,
};

export const iconTransition: Transition = {
  type: "spring",
  duration: 0.3,
  bounce: 0,
};

export const itemVariants: Variants = {
  hidden: { opacity: 0, y: 6 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.enter, ease: MOTION_EASE },
  },
  exit: {
    opacity: 0,
    y: -4,
    transition: { duration: MOTION_DURATION.exit, ease: MOTION_EASE_IN },
  },
};

export const panelVariants: Variants = {
  hidden: { opacity: 0, y: 4, scale: 0.985 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: MOTION_DURATION.panel, ease: MOTION_EASE },
  },
  exit: {
    opacity: 0,
    y: -2,
    scale: 0.99,
    transition: { duration: MOTION_DURATION.exit, ease: MOTION_EASE_IN },
  },
};

export const iconVariants: Variants = {
  hidden: { opacity: 0, scale: 0.25, filter: "blur(4px)" },
  visible: { opacity: 1, scale: 1, filter: "blur(0px)" },
  exit: { opacity: 0, scale: 0.25, filter: "blur(4px)" },
};

export const overlayVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: MOTION_DURATION.enter, ease: MOTION_EASE } },
  exit: { opacity: 0, transition: { duration: MOTION_DURATION.exit, ease: MOTION_EASE_IN } },
};

export const reducedDialogVariants: Variants = {
  hidden: { opacity: 0, x: "-50%", y: "-50%", scale: 1 },
  visible: {
    opacity: 1,
    x: "-50%",
    y: "-50%",
    scale: 1,
    transition: { duration: MOTION_DURATION.enter, ease: MOTION_EASE },
  },
  exit: {
    opacity: 0,
    x: "-50%",
    y: "-50%",
    scale: 1,
    transition: { duration: MOTION_DURATION.exit, ease: MOTION_EASE_IN },
  },
};

export const dialogVariants: Variants = {
  hidden: { opacity: 0, x: "-50%", y: "calc(-50% + 8px)", scale: 0.985 },
  visible: {
    opacity: 1,
    x: "-50%",
    y: "-50%",
    scale: 1,
    transition: { duration: MOTION_DURATION.panel, ease: MOTION_EASE },
  },
  exit: {
    opacity: 0,
    x: "-50%",
    y: "calc(-50% - 2px)",
    scale: 0.99,
    transition: { duration: MOTION_DURATION.exit, ease: MOTION_EASE_IN },
  },
};
