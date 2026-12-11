"use client";

import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId } from "react";

/**
 * One sidebar row (DESIGN.md section 6, "Sidebar items"): 36 px (44 px on touch), 8 px radius, a
 * 16 px icon and a one-line label. Hover fills with `hover`; the current item is `primary-soft`
 * with `aria-current="page"`.
 */
export function SidebarItem({
  href,
  icon: Icon,
  children,
  meta,
  active = false,
  onNavigate,
  className,
}: {
  href: string;
  icon?: LucideIcon;
  children: ReactNode;
  /** Small trailing text, such as a relative date. */
  meta?: ReactNode;
  active?: boolean;
  /** Called on click, so the mobile sheet can close. */
  onNavigate?: () => void;
  className?: string;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/sidebar-item flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1.5 type-ui text-foreground-soft focus-ring-inset hover:bg-hover hover:text-foreground aria-[current=page]:bg-primary-soft aria-[current=page]:font-medium aria-[current=page]:text-foreground pointer-coarse:min-h-11",
        className,
      )}
    >
      {Icon && (
        <Icon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground group-aria-[current=page]/sidebar-item:text-foreground"
        />
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {meta && <span className="shrink-0 type-meta text-muted-foreground">{meta}</span>}
    </Link>
  );
}

/**
 * A group of rows under a small sentence-case title. The title is the group's name
 * (`role="group"`), not a heading: the sidebar comes before `main`, so an `h2` here would put four
 * headings ahead of every page's `h1`. No landmark either, so the sidebar stays one nav. The label
 * id comes from `useId`, because the docked sidebar and the mobile sheet can both be in the page.
 */
export function SidebarSection({
  title,
  icon: Icon,
  action,
  children,
  id,
}: {
  title: string;
  icon?: LucideIcon;
  /** A small control on the right of the title (for example "New folder"). */
  action?: ReactNode;
  children: ReactNode;
  /** A stable name for the section, exposed as `data-section`. */
  id: string;
}) {
  const labelId = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls; this groups links.
    <div role="group" aria-labelledby={labelId} data-section={id} className="flex flex-col gap-0.5">
      <div className="flex h-8 items-center gap-2 px-2.5">
        {Icon && <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
        <p id={labelId} className="min-w-0 flex-1 truncate type-label text-muted-foreground">
          {title}
        </p>
        {action}
      </div>
      {children}
    </div>
  );
}

/** A quiet one-line note inside a section (empty and error states). */
export function SidebarNote({ children }: { children: ReactNode }) {
  return <p className="px-2.5 py-1.5 type-ui-sm text-muted-foreground">{children}</p>;
}
