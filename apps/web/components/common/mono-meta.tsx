import { cn } from "cn";
import { Fragment, type ReactNode } from "react";

/**
 * A line of metadata in `meta` type, items joined by " · " (for example "v2 · 214 pp · 9 Dec 2026").
 * Empty items (null, false, "") are skipped. The separators are hidden from screen readers.
 */
export function MonoMeta({
  items,
  as: Element = "p",
  className,
}: {
  items: ReactNode[];
  as?: "p" | "span" | "div";
  className?: string;
}) {
  const shown = items.filter(
    (item) => item !== null && item !== undefined && item !== false && item !== "",
  );
  if (shown.length === 0) return null;
  return (
    <Element className={cn("type-meta text-muted-foreground", className)}>
      {shown.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional items that are never reordered.
        <Fragment key={index}>
          {index > 0 && <span aria-hidden="true"> · </span>}
          {item}
        </Fragment>
      ))}
    </Element>
  );
}
