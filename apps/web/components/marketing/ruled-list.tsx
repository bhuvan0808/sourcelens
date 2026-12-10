import { cn } from "cn";
import type { ReactNode } from "react";

export interface RuledItem {
  /** A short lead-in, set in the foreground colour. It doubles as the item's key, so keep leads unique. */
  lead: string;
  body: ReactNode;
}

/**
 * Statements with a bold lead-in, each on its own card, two to a row from 640 px (pass
 * `lg:grid-cols-3` for three): the long-form pages' plain list.
 */
export function RuledList({
  items,
  className,
}: {
  items: readonly RuledItem[];
  className?: string;
}) {
  return (
    <ul className={cn("grid gap-3 sm:grid-cols-2", className)}>
      {items.map((item) => (
        <li key={item.lead} className="rounded-2xl border border-border bg-card p-5">
          <p className="type-ui text-foreground-soft">
            <strong className="mb-1 block font-heading text-base font-semibold text-foreground">
              {item.lead}
            </strong>{" "}
            {item.body}
          </p>
        </li>
      ))}
    </ul>
  );
}
