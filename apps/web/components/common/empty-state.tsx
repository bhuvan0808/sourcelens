import { cn } from "cn";
import { InboxIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * DESIGN.md section 6 ("Empty states") and 8: a 20 px icon in a `primary-soft` circle, a short
 * line that names the state, one sentence and one action, centred on a card. For example label
 * "No receipts yet", sentence "When you delete a document, a receipt here records what was
 * removed and when.", action a "Go to your library" button.
 */
export function EmptyState({
  label,
  children,
  action,
  icon: Icon = InboxIcon,
  className,
}: {
  label: ReactNode;
  /** One sentence. */
  children: ReactNode;
  action?: ReactNode;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex w-full flex-col items-center gap-3 rounded-2xl border border-border bg-card px-6 py-10 text-center",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-11 place-items-center rounded-full bg-primary-soft text-foreground"
      >
        <Icon className="size-5" />
      </span>
      <div className="flex flex-col gap-1.5">
        <p className="font-heading text-lg leading-snug font-semibold tracking-[-0.02em] text-foreground">
          {label}
        </p>
        <p className="max-w-measure type-ui text-foreground-soft">{children}</p>
      </div>
      {action && <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
