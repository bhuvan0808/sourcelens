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
 * DESIGN.md section 6: raised surface, strong border, 12 px radius, one at a time. Confirmations
 * and undo only; anything the user must act on is shown inline. Status icons use the approved
 * status colours (DESIGN.md section 2), always beside the toast's words.
 */
function Toaster({ ...props }: ToasterProps) {
  return (
    <Sonner
      theme="dark"
      position="bottom-right"
      visibleToasts={1}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon aria-hidden="true" className="size-4 text-status-success" />,
        info: <InfoIcon aria-hidden="true" className="size-4 text-muted-foreground" />,
        warning: <TriangleAlertIcon aria-hidden="true" className="size-4 text-status-warning" />,
        error: <CircleAlertIcon aria-hidden="true" className="size-4 text-status-error" />,
        loading: <HourglassIcon aria-hidden="true" className="size-4 text-muted-foreground" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--foreground)",
          "--normal-border": "var(--border-strong)",
          "--border-radius": "12px",
        } as React.CSSProperties
      }
      {...props}
    />
  );
}

export { Toaster };
