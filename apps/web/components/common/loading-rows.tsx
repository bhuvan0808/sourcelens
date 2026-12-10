import { cn } from "cn";

import { Skeleton } from "@/components/ui/skeleton";

const WIDTHS = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-1/3"] as const;

/**
 * Static placeholder rows for a list that is loading (no shimmer: DESIGN.md 7.1).
 * Announces `label` once through a polite status region.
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
    <div role="status" aria-live="polite" className={cn("flex flex-col", className)}>
      <span className="sr-only">{label}</span>
      {keys.map((key, row) => (
        <div key={key} className="flex flex-col gap-2 border-b border-rule py-4">
          <Skeleton className={cn("h-4", WIDTHS[row % WIDTHS.length])} />
          <Skeleton className="h-3 w-1/4" />
        </div>
      ))}
    </div>
  );
}
