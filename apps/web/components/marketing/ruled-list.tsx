import { cn } from "cn";
import type { ReactNode } from "react";

export interface RuledItem {
  /** A short lead-in, set in ink. It doubles as the item's key, so keep leads unique. */
  lead: string;
  body: ReactNode;
}

/** Statements with a bold lead-in, separated by hairlines: the long-form pages' plain list. */
export function RuledList({
  items,
  className,
}: {
  items: readonly RuledItem[];
  className?: string;
}) {
  return (
    <ul className={cn("border-b border-rule", className)}>
      {items.map((item) => (
        <li key={item.lead} className="border-t border-rule py-4">
          <p className="max-w-measure type-reading text-muted-foreground">
            <strong className="font-medium text-foreground">{item.lead}</strong> {item.body}
          </p>
        </li>
      ))}
    </ul>
  );
}
