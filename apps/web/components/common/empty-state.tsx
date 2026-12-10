import { cn } from "cn";
import type { ReactNode } from "react";

/**
 * DESIGN.md section 5: a mono label, one serif sentence and one action. No illustrations.
 * For example label "NO DOCUMENTS YET", sentence "Add a PDF to start asking questions.",
 * action an "Upload a PDF" button.
 */
export function EmptyState({
  label,
  children,
  action,
  className,
}: {
  label: ReactNode;
  /** One sentence. */
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-start gap-3 py-10", className)}>
      <p className="type-label text-muted-foreground">{label}</p>
      <p className="max-w-measure type-reading text-foreground">{children}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
