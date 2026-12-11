import { cn } from "cn";
import type { ReactNode } from "react";

/**
 * A horizontal divider. `default` is the decorative hairline (`border`), `strong` one that must
 * be seen (`border-strong`), `dashed` the tear lines of a receipt slip.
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
        variant === "default" && "border-border",
        variant === "strong" && "border-border-strong",
        variant === "dashed" && "border-dashed border-border-strong",
        className,
      )}
    />
  );
}

/**
 * A section heading in the app's look (the same as `SectionTitle` on the long-form pages): an
 * <h2> in Outfit with a short violet bar before it, no rule and no section number. Pass `id` to
 * link to it. `number` is accepted for older callers and not shown.
 */
export function SectionHeading({
  children,
  id,
  className,
}: {
  /** @deprecated Section numbers are no longer shown (DESIGN.md section 1). */
  number?: string;
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <span aria-hidden="true" className="h-6 w-1 shrink-0 rounded-full bg-primary" />
      {/* <html> has scroll-padding-top for the sticky top bar; this adds 16 px of air under it. */}
      <h2 id={id} className="scroll-mt-4 type-title text-foreground">
        {children}
      </h2>
    </div>
  );
}
