import { cn } from "cn";
import type * as React from "react";

/** A static block shaped like the content it stands for. Wrap groups in a `role="status"` region with a label. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("rounded-md bg-muted", className)}
      {...props}
    />
  );
}

export { Skeleton };
