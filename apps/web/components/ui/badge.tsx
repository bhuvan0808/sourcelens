import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

/**
 * A small rounded chip (DESIGN.md section 6): 12 px medium. `default` is primary-soft,
 * `secondary` raised, `outline` a strong border only. The status variants use the approved status
 * colours (DESIGN.md section 2; globals.css "Status"): pair every one with words or an icon.
 * `citation` is coral with night text: only for evidence (a cited count, the one "found" badge).
 */
const badgeVariants = cva(
  "group/badge inline-flex h-5.5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border px-2 text-xs leading-none font-medium whitespace-nowrap [font-variant-numeric:tabular-nums] [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary-soft text-primary",
        secondary: "border-transparent bg-muted text-foreground",
        outline: "border-border-strong bg-transparent text-foreground-soft",
        success: "border-status-border bg-status-success-soft text-status-success",
        warning: "border-status-border bg-status-warning-soft text-status-warning",
        caution: "border-status-border bg-status-warning-soft text-status-warning",
        destructive: "border-status-border bg-status-error-soft text-status-error",
        citation: "border-transparent bg-citation text-citation-foreground",
        ghost: "border-transparent px-0 text-muted-foreground",
        link: "border-transparent px-0 text-primary underline decoration-1 underline-offset-3 hover:decoration-2",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props,
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  });
}

export { Badge, badgeVariants };
