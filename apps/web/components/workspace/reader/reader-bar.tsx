"use client";

import { cn } from "cn";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * The reader's bar under the header: actions on the left (back to the answer, the brief), page
 * and zoom controls on the right. The same frame shows while the PDF loads or fails, so the
 * actions never move.
 */
export function ReaderBar({
  start,
  end,
  className,
}: {
  start?: ReactNode;
  end?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule bg-background px-2 py-1",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-1">{start}</div>
      {end && <div className="ml-auto flex shrink-0 items-center gap-0.5">{end}</div>}
    </div>
  );
}

/** A static stand-in for a page while the PDF downloads or opens (no shimmer, DESIGN.md 7.1). */
export function ReaderSkeleton({ label, start }: { label: string; start?: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ReaderBar start={start} />
      <div
        role="status"
        className="flex min-h-0 flex-1 justify-center overflow-hidden bg-canvas px-4 py-6"
      >
        <span className="sr-only">{label}</span>
        <div
          aria-hidden="true"
          className="aspect-[17/22] w-full max-w-2xl bg-surface shadow-page"
        />
      </div>
    </div>
  );
}

/** Whether a key press belongs to a text field rather than to a shortcut. */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/**
 * An icon button whose tooltip names it and shows its keyboard shortcut. Disabled, it stays
 * focusable (`aria-disabled`): a button that disables itself under the keyboard, such as "Next
 * page" on the last page, keeps focus, so the reader's shortcuts keep working.
 */
export function ToolButton({
  label,
  shortcut,
  onClick,
  disabled,
  children,
}: {
  label: string;
  /** The key, as shown in the tooltip ("N", "+"). */
  shortcut?: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            onClick={onClick}
            disabled={disabled}
            focusableWhenDisabled
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>
        {label}
        {shortcut && <Kbd>{shortcut}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}
