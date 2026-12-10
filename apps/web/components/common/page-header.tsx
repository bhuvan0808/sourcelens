import { cn } from "cn";
import type { ReactNode } from "react";

/**
 * The top of a page and its only <h1>: an optional mono eyebrow, the title in `display`, an
 * optional serif description and actions on the right (below on small screens).
 */
export function PageHeader({
  title,
  eyebrow,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-6 border-b border-rule pb-8 md:flex-row md:items-end md:justify-between",
        className,
      )}
    >
      <div className="min-w-0">
        {eyebrow && <p className="mb-3 type-label text-muted-foreground">{eyebrow}</p>}
        <h1 className="type-display text-foreground">{title}</h1>
        {description && (
          <p className="mt-3 max-w-measure type-reading text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** The standard page body width and padding: 1200 px maximum with the outer gutter. */
export function PageContainer({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mx-auto w-full max-w-page px-gutter py-10 md:py-14", className)}>
      {children}
    </div>
  );
}
