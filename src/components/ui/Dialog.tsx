import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "../../lib/cn";
import { dialogVariants, overlayVariants, reducedDialogVariants } from "../../lib/motion";

export function Dialog({
  open,
  onOpenChange,
  children,
  className,
  onExitComplete,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  className?: string;
  onExitComplete?: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal forceMount>
        <AnimatePresence initial={false} onExitComplete={onExitComplete}>
          {open && (
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                key="dialog-overlay"
                data-motion-overlay
                className="fixed inset-0 z-[130] bg-ink/18 backdrop-blur-[2px] data-[state=closed]:pointer-events-none"
                variants={overlayVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
              />
            </DialogPrimitive.Overlay>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {open && (
            <DialogPrimitive.Content
              asChild
              forceMount
              aria-modal="true"
              onCloseAutoFocus={onCloseAutoFocus}
              onEscapeKeyDown={(event) => {
                if (document.querySelector('[data-picker-panel]')) event.preventDefault();
              }}
            >
              <motion.div
                key="dialog-content"
                data-motion-dialog
                className={cn(
                  "fixed left-1/2 top-1/2 z-[140] flex h-[min(620px,calc(100dvh-72px))] w-[min(800px,calc(100vw-32px))] flex-col overflow-visible rounded-2xl bg-surface text-ink shadow-[0_0_0_1px_var(--hairline-08),0_24px_80px_var(--shadow-drop-24)] outline-none data-[state=closed]:pointer-events-none",
                  className,
                )}
                variants={reduceMotion ? reducedDialogVariants : dialogVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
              >
                {/* Picker portals attach here, inside the focus scope but outside the clipped content. */}
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
                  {children}
                </div>
              </motion.div>
            </DialogPrimitive.Content>
          )}
        </AnimatePresence>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;
