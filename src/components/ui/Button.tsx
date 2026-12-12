import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium outline-none transition-[color,background-color,box-shadow,opacity,scale] duration-150 ease-out focus-visible:shadow-[0_0_0_3px_var(--ring-accent-18)] disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        default: "bg-accent-solid text-white shadow-[0_1px_2px_var(--shadow-accent-22)] hover:bg-accent-solid-strong",
        secondary: "bg-surface-2 text-ink shadow-[inset_0_0_0_1px_var(--hairline-inset)] hover:bg-raised",
        outline: "bg-surface text-ink shadow-[0_0_0_1px_var(--hairline-10),0_1px_2px_var(--shadow-drop-05)] hover:bg-surface-2",
        ghost: "text-ink-muted hover:bg-surface-2 hover:text-ink",
        destructive: "bg-danger-solid text-white shadow-sm hover:bg-danger-solid/90",
      },
      size: {
        default: "h-10 px-4",
        sm: "h-9 rounded-md px-3 text-xs",
        xs: "h-8 rounded-md px-2.5 text-xs",
        icon: "h-10 w-10 p-0",
        iconSm: "h-8 w-8 rounded-md p-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  staticPress?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, staticPress = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        data-static-press={staticPress ? "" : undefined}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };
