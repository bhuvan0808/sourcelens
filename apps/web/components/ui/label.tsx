"use client";

import { cn } from "cn";
import type * as React from "react";

/** DESIGN.md section 5: labels sit above inputs in `ui-sm` 500, sentence case. */
function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: callers pass htmlFor or nest the control.
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 type-ui-sm font-medium text-foreground select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50 peer-data-[slot=checkbox]:type-ui peer-data-[slot=checkbox]:font-normal peer-data-[slot=radio-group-item]:type-ui peer-data-[slot=radio-group-item]:font-normal peer-data-[slot=switch]:type-ui peer-data-[slot=switch]:font-normal",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
