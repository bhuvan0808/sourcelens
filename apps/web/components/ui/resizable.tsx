"use client";

import { cn } from "cn";
import * as ResizablePrimitive from "react-resizable-panels";

/**
 * react-resizable-panels v4: sizes given as numbers are pixels, strings are percentages ("60%").
 * The workspace's sizes are the constants at the top of components/workspace/workspace.tsx.
 *
 * The pointer's grab zone is the library's default (`resizeTargetMinimumSize`: 10 px for a mouse,
 * 20 px for touch, centred on the handle). Do not widen it without moving the reader's scrollbar:
 * that 15 px scrollbar sits against the handle, and at 24 px the zone covered 12 px of it, so a
 * scrollbar drag resized the panes instead of scrolling (measured in Chromium on Windows, December
 * 2026). The handle also takes the arrow keys.
 */
function ResizablePanelGroup({ className, ...props }: ResizablePrimitive.GroupProps) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      className={cn("flex h-full w-full aria-[orientation=vertical]:flex-col", className)}
      {...props}
    />
  );
}

function ResizablePanel({ ...props }: ResizablePrimitive.PanelProps) {
  return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} />;
}

/**
 * A 1 px `border` rule with an 8 px strip of its own under the pointer. Hover shows the strong
 * border colour; dragging and keyboard focus show `ring`.
 */
function ResizableHandle({
  withHandle,
  className,
  ...props
}: ResizablePrimitive.SeparatorProps & {
  withHandle?: boolean;
}) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      className={cn(
        "relative flex w-px items-center justify-center bg-border outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-2 after:-translate-x-1/2 hover:bg-input focus-visible:bg-ring focus-visible:after:w-0.5 focus-visible:after:bg-ring data-[separator=active]:bg-ring aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:h-2 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 aria-[orientation=horizontal]:focus-visible:after:h-0.5 aria-[orientation=horizontal]:focus-visible:after:w-full [&[aria-orientation=horizontal]>div]:rotate-90",
        className,
      )}
      {...props}
    >
      {withHandle && <div className="z-10 flex h-6 w-1 shrink-0 rounded-full bg-input" />}
    </ResizablePrimitive.Separator>
  );
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
