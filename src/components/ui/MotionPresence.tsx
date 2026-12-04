import { forwardRef, type ReactNode } from "react";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
  type HTMLMotionProps,
} from "motion/react";
import {
  iconTransition,
  iconVariants,
  itemVariants,
  layoutTransition,
  MOTION_DURATION,
  MOTION_EASE,
  MOTION_EASE_IN,
  overlayVariants,
  panelVariants,
} from "../../lib/motion";
import { cn } from "../../lib/cn";

export function Presence({
  children,
  mode = "popLayout",
}: {
  children: ReactNode;
  mode?: "sync" | "popLayout" | "wait";
}) {
  return <AnimatePresence initial={false} mode={mode}>{children}</AnimatePresence>;
}

export const MotionItem = forwardRef<HTMLDivElement, HTMLMotionProps<"div">>(
  ({ children, style, ...props }, ref) => {
    const isPresent = useIsPresent();
    const reduceMotion = useReducedMotion();
    return (
      <motion.div
        ref={ref}
        data-motion-item
        data-motion-state={isPresent ? "present" : "exiting"}
        variants={reduceMotion ? overlayVariants : itemVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
        layout={reduceMotion ? false : "position"}
        transition={reduceMotion ? undefined : layoutTransition}
        style={{ ...style, pointerEvents: isPresent ? style?.pointerEvents : "none" }}
        {...props}
      >
        {children}
      </motion.div>
    );
  },
);
MotionItem.displayName = "MotionItem";

export const MotionPanel = forwardRef<HTMLDivElement, HTMLMotionProps<"div">>(
  ({ children, style, ...props }, ref) => {
    const isPresent = useIsPresent();
    const reduceMotion = useReducedMotion();
    return (
      <motion.div
        ref={ref}
        data-motion-panel
        data-motion-state={isPresent ? "present" : "exiting"}
        variants={reduceMotion ? overlayVariants : panelVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
        style={{ ...style, pointerEvents: isPresent ? style?.pointerEvents : "none" }}
        {...props}
      >
        {children}
      </motion.div>
    );
  },
);
MotionPanel.displayName = "MotionPanel";

export function MotionCollapse({
  present,
  children,
  className,
}: {
  present: boolean;
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {present && (
        <MotionCollapseContent
          key="motion-collapse"
          className={cn("overflow-hidden", className)}
          reduceMotion={reduceMotion}
        >
          {children}
        </MotionCollapseContent>
      )}
    </AnimatePresence>
  );
}

function MotionCollapseContent({
  children,
  className,
  reduceMotion,
}: {
  children: ReactNode;
  className?: string;
  reduceMotion: boolean | null;
}) {
  const isPresent = useIsPresent();
  return (
    <motion.div
      data-motion-collapse
      data-motion-state={isPresent ? "present" : "exiting"}
      className={className}
      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0, y: -4 }}
      animate={reduceMotion ? { opacity: 1 } : { height: "auto", opacity: 1, y: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0, y: -2 }}
      transition={{
        duration: reduceMotion ? 0.01 : MOTION_DURATION.enter,
        ease: MOTION_EASE,
      }}
      style={{ pointerEvents: isPresent ? undefined : "none" }}
    >
      {children}
    </motion.div>
  );
}

export function MotionIconSwap({
  stateKey,
  children,
  className,
}: {
  stateKey: string;
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <span className={cn("relative inline-grid place-items-center", className)}>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={stateKey}
          data-motion-icon
          className="col-start-1 row-start-1 inline-grid place-items-center"
          variants={reduceMotion ? overlayVariants : iconVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          transition={reduceMotion ? undefined : iconTransition}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export function MotionError({ children }: { children: ReactNode }) {
  const isPresent = useIsPresent();
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      data-motion-error
      data-motion-state={isPresent ? "present" : "exiting"}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
      animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -2 }}
      transition={{ duration: MOTION_DURATION.exit, ease: MOTION_EASE_IN }}
      style={{ pointerEvents: isPresent ? undefined : "none" }}
    >
      {children}
    </motion.div>
  );
}
