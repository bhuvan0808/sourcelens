"use client";

import { APP_NAV } from "@/components/shell/app-nav";
import { useHeaderSlotRef } from "@/components/shell/header-slot";
import { NavLink } from "@/components/shell/nav-link";
import { UserMenu } from "@/components/shell/user-menu";
import { Wordmark } from "@/components/shell/wordmark";

/**
 * The signed-in header: one 48 px bar on paper with a hairline below. Wordmark, the section
 * links (in the account menu under 768 px), a slot for page content (`HeaderSlot`), and the
 * account menu. Rendered by app/(app)/layout.tsx.
 */
export function SiteHeader() {
  const slotRef = useHeaderSlotRef();

  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-background">
      <div className="flex h-12 items-center gap-4 px-4 md:gap-6 md:px-6">
        <Wordmark href="/library" />
        <nav aria-label="Main" className="hidden h-full md:block">
          <ul className="flex h-full items-stretch gap-5">
            {APP_NAV.map((item) => (
              <li key={item.href} className="flex">
                <NavLink href={item.href}>{item.label}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div
          ref={slotRef}
          data-slot="header-slot"
          className="flex min-w-0 flex-1 items-center gap-3"
        />
        <UserMenu />
      </div>
    </header>
  );
}
