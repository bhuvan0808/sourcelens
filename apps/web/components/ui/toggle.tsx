"use client";

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

/** Pressed: primary-soft with link-coloured text. Inter 14/500, sentence case. */
const toggleVariants = cva(
  "group/toggle inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg type-ui font-medium whitespace-nowrap text-foreground select-none hover:bg-hover disabled:pointer-events-none disabled:opacity-50 data-disabled:pointer-events-none data-disabled:opacity-50 aria-pressed:bg-primary-soft aria-pressed:text-primary data-pressed:bg-primary-soft data-pressed:text-primary [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline:
          "border border-input bg-transparent aria-pressed:border-primary data-pressed:border-primary",
      },
      size: {
        default: "h-9 min-w-9 px-3 pointer-coarse:h-11 pointer-coarse:min-w-11",
        sm: "h-8 min-w-8 px-2.5 pointer-coarse:h-11 pointer-coarse:min-w-11",
        lg: "h-10 min-w-10 px-4 pointer-coarse:h-11 pointer-coarse:min-w-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Toggle({
  className,
  variant = "default",
  size = "default",
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Toggle, toggleVariants };
