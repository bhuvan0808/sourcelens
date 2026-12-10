import { cn } from "cn";

import { Skeleton } from "@/components/ui/skeleton";

const WIDTHS = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-1/3"] as const;

/**
 * Static placeholder rows for a list that is loading, shaped like the lists they stand in for: a
 * card with rows divided by hairlines (no shimmer: DESIGN.md section 8). Announces `label` once
 * through a polite status region.
 */
export function LoadingRows({
  rows = 3,
  label = "Loading",
  className,
}: {
  rows?: number;
  label?: string;
  className?: string;
}) {
  const keys = Array.from({ length: rows }, (_, row) => `row-${row}`);
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card",
        className,
      )}
    >
      <span className="sr-only">{label}</span>
      {keys.map((key, row) => (
        <div key={key} className="flex items-center gap-3 px-4 py-4">
          <Skeleton className="size-9 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className={cn("h-4", WIDTHS[row % WIDTHS.length])} />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
