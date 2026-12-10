"use client";

import { cn } from "cn";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** True when `pathname` is `href` or a page below it. */
export function isCurrentPath(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * A text navigation link for a bar. The current section gets `aria-current="page"`, foreground
 * text and a 2 px primary rule along the bottom. (The app shell's own links are sidebar items.)
 */
export function NavLink({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  const current = isCurrentPath(usePathname(), href);
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "relative flex h-full items-center type-ui font-medium whitespace-nowrap text-muted-foreground hover:text-foreground focus-ring-inset aria-[current=page]:text-foreground",
        "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary after:opacity-0 aria-[current=page]:after:opacity-100",
        className,
      )}
    >
      {children}
    </Link>
  );
}
