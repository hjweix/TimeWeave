import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { dialogVariants, overlayVariants, reducedDialogVariants } from "../../lib/motion";
import { Button } from "./Button";

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "确认删除",
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <AlertDialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialogPrimitive.Portal forceMount>
        <AnimatePresence initial={false}>
          {open && (
            <AlertDialogPrimitive.Overlay asChild forceMount>
              <motion.div
                key="confirm-overlay"
                data-motion-overlay
                className="fixed inset-0 z-[180] bg-ink/20 backdrop-blur-[2px] data-[state=closed]:pointer-events-none"
                variants={overlayVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
              />
            </AlertDialogPrimitive.Overlay>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {open && (
            <AlertDialogPrimitive.Content asChild forceMount>
              <motion.div
                key="confirm-content"
                data-motion-dialog
                className="fixed left-1/2 top-1/2 z-[190] w-[min(420px,calc(100vw-32px))] rounded-2xl bg-surface p-5 text-ink shadow-[0_0_0_1px_var(--hairline-08),0_24px_80px_var(--shadow-drop-24)] outline-none data-[state=closed]:pointer-events-none"
                variants={reduceMotion ? reducedDialogVariants : dialogVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
              >
                <AlertDialogPrimitive.Title className="text-balance text-base font-semibold">{title}</AlertDialogPrimitive.Title>
                <AlertDialogPrimitive.Description className="mt-2 text-pretty text-sm leading-6 text-ink-muted">
                  {description}
                </AlertDialogPrimitive.Description>
                <div className="mt-5 flex justify-end gap-2">
                  <AlertDialogPrimitive.Cancel asChild>
                    <Button variant="ghost">取消</Button>
                  </AlertDialogPrimitive.Cancel>
                  <AlertDialogPrimitive.Action asChild>
                    <Button variant="destructive" onClick={onConfirm}>{confirmLabel}</Button>
                  </AlertDialogPrimitive.Action>
                </div>
              </motion.div>
            </AlertDialogPrimitive.Content>
          )}
        </AnimatePresence>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
}
