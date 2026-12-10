import { cn } from "cn";
import type { ReactNode } from "react";

/**
 * A horizontal hairline. `strong` for rules that carry meaning, `dashed` for receipts
 * (DESIGN.md: "dashed rules, like a till slip").
 */
export function Rule({
  variant = "default",
  className,
}: {
  variant?: "default" | "strong" | "dashed";
  className?: string;
}) {
  return (
    <hr
      className={cn(
        "w-full border-0 border-t",
        variant === "default" && "border-rule",
        variant === "strong" && "border-rule-strong",
        variant === "dashed" && "border-dashed border-rule-strong",
        className,
      )}
    />
  );
}

/**
 * A section start: a hairline, a mono section number ("01") and a heading in `title`
 * (DESIGN.md section 4: rules and numbers, not cards). Renders an <h2>; pass `id` to link to it.
 */
export function SectionHeading({
  number,
  children,
  id,
  className,
}: {
  number?: string;
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <div className={cn("border-t border-rule pt-4", className)}>
      <div className="flex items-baseline gap-4">
        {number && (
          <span aria-hidden="true" className="type-label text-muted-foreground">
            {number}
          </span>
        )}
        <h2 id={id} className="type-title text-foreground">
          {children}
        </h2>
      </div>
    </div>
  );
}
