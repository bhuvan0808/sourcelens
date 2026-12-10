"use client";

import {
  CircleAlertIcon,
  CircleCheckIcon,
  HourglassIcon,
  InfoIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * DESIGN.md section 5: white surface, 1 px rule, square, one at a time. Confirmations and
 * undo only; anything the user must act on is shown inline. Light only.
 */
function Toaster({ ...props }: ToasterProps) {
  return (
    <Sonner
      theme="light"
      position="bottom-right"
      visibleToasts={1}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon aria-hidden="true" className="size-4 text-verified" />,
        info: <InfoIcon aria-hidden="true" className="size-4 text-ink-muted" />,
        warning: <TriangleAlertIcon aria-hidden="true" className="size-4 text-caution" />,
        error: <CircleAlertIcon aria-hidden="true" className="size-4 text-danger" />,
        loading: <HourglassIcon aria-hidden="true" className="size-4 text-ink-muted" />,
      }}
      style={
        {
          "--normal-bg": "var(--surface)",
          "--normal-text": "var(--ink)",
          "--normal-border": "var(--rule)",
          "--border-radius": "0px",
        } as React.CSSProperties
      }
      {...props}
    />
  );
}

export { Toaster };
