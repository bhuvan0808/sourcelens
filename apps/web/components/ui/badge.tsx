import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

/**
 * A small square chip in `meta` type. DESIGN.md section 5, "Version chip": 1 px rule-strong
 * border, `v2`; stale is caution text, `v1 · replaced`. Never coral. A badge never carries
 * status alone: pair colour with words.
 */
const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-none border px-1.5 type-meta whitespace-nowrap [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "border-rule-strong text-foreground",
        secondary: "border-transparent bg-muted text-foreground",
        outline: "border-rule text-muted-foreground",
        caution: "border-rule-strong text-caution",
        destructive: "border-rule-strong text-destructive",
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
