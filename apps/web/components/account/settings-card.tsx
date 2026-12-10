import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * One section of a settings-style page (account, receipts): a card with an icon in a soft circle
 * and a `title` heading (an <h2> with `id`, which the section is labelled by).
 */
export function SettingsCard({
  id,
  title,
  icon: Icon,
  description,
  children,
  className,
}: {
  id: string;
  title: ReactNode;
  icon?: LucideIcon;
  /** One sentence under the title. */
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "flex min-w-0 flex-col gap-5 rounded-2xl border border-border bg-card p-5 shadow-card sm:p-6",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        {Icon && (
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-foreground"
          >
            <Icon className="size-4" />
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-1 pt-1">
          <h2 id={id} className="type-title text-foreground">
            {title}
          </h2>
          {description && <p className="type-ui text-muted-foreground">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}
