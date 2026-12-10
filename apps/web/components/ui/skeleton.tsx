import { cn } from "cn";
import type * as React from "react";

/** A static block (DESIGN.md 7.1: no loops). Wrap groups in a `role="status"` region with a label. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="skeleton" aria-hidden="true" className={cn("bg-muted", className)} {...props} />
  );
}

export { Skeleton };
