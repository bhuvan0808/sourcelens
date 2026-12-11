import { cn } from "cn";
import type { ReactNode } from "react";

/**
 * A section heading on the long-form pages (/how-it-works, /privacy): an <h2> in Outfit with a
 * short violet bar before it. Pass `id` so the section can be labelled by and linked to it. The
 * page already keeps anchors clear of the sticky top bar (`scroll-padding-top` on <html>), so the
 * heading adds only a little air: a linked heading lands 16 px under that line.
 */
export function SectionTitle({
  id,
  children,
  className,
}: {
  id: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <span aria-hidden="true" className="h-6 w-1 shrink-0 rounded-full bg-primary" />
      <h2 id={id} className="scroll-mt-4 type-title text-foreground sm:text-2xl">
        {children}
      </h2>
    </div>
  );
}
