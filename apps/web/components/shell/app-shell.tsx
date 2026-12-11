"use client";

import { cn } from "cn";
import { usePathname } from "next/navigation";
import { type ReactNode, useLayoutEffect, useRef } from "react";

import { AppSidebarContent } from "@/components/shell/app-sidebar";
import { HeaderSlotProvider } from "@/components/shell/header-slot";
import { DOCKED_QUERY, SidebarProvider, useSidebar } from "@/components/shell/sidebar-state";
import { TopBar } from "@/components/shell/top-bar";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { DURATION, EASE_CSS } from "@/lib/motion";

/** Pages whose panes fill the width: they change size once and do not glide with the sidebar. */
const FULL_WIDTH_PATHS: readonly string[] = ["/workspace"];

/** The name of the animation that moves `main` with the sidebar, so a new one can replace it. */
const FOLLOW_ANIMATION = "sidebar-follow";

/**
 * The app shell (DESIGN.md section 7): the top bar, the left sidebar (docked from 1024 px, a sheet
 * below), and `main#main`. Rendered by the "/" layout (signed in or not) and the signed-in (app)
 * layout. The session comes from the server layout through `ViewerProvider`; read it with
 * `useOptionalViewer()` (null when signed out).
 *
 * The shell draws no footer. `main` is a flex column that fills the height below the top bar, so
 * a page that needs a full-height area (the workspace) uses `h-app` or `flex-1 min-h-0`; a page
 * that wants the footer renders `<SiteFooter />` itself at its end (the home does).
 *
 * `sidebarOpen` is the docked sidebar's state as the server layout read it from the "sl-sidebar"
 * cookie (`sidebarOpenFromCookie`), so the first render matches the person's choice.
 *
 * Showing or hiding the docked sidebar (DESIGN.md section 9) changes the layout once and moves
 * everything else with transforms: the rail's width switches in one step, the sidebar slides over
 * 200 ms, and the page glides to its new place. Nothing is laid out per frame, which matters in the
 * workspace: the PDF reader re-fits its pages on every change of width.
 */
export function AppShell({
  children,
  sidebarOpen = true,
}: {
  children: ReactNode;
  sidebarOpen?: boolean;
}) {
  return (
    <SidebarProvider initialDocked={sidebarOpen}>
      <HeaderSlotProvider>
        <div className="flex min-h-dvh flex-col">
          <TopBar variant="app" />
          {/* Clipped sideways: while the page glides it may reach past the right edge. */}
          <div className="flex min-h-0 flex-1 overflow-x-clip">
            <DockedSidebar />
            <ShellMain>{children}</ShellMain>
          </div>
        </div>
        <MobileSidebar />
      </HeaderSlotProvider>
    </SidebarProvider>
  );
}

/**
 * The docked sidebar: a rail that holds its place in the row, and the sidebar itself, which keeps
 * its 256 px whatever the rail does, so its text never reflows. Closed, the rail is 0 px wide and
 * the sidebar is slid out, hidden and inert: Tab skips it and screen readers do not read it.
 */
function DockedSidebar() {
  const sidebar = useSidebar();
  const open = sidebar?.docked ?? true;
  const animated = sidebar?.animated ?? false;
  const state = open ? "open" : "closed";
  return (
    <div
      data-slot="sidebar-rail"
      data-state={state}
      className="hidden w-(--sidebar-width) shrink-0 data-[state=closed]:w-0 lg:block"
    >
      <nav
        id="app-sidebar"
        aria-label="Sidebar"
        data-state={state}
        inert={!open}
        className={cn(
          "sticky top-14 z-30 h-[calc(100dvh-var(--top-bar-height))] w-(--sidebar-width) overflow-y-auto overscroll-contain border-r border-border bg-sidebar scrollbar-thin data-[state=closed]:invisible data-[state=closed]:-translate-x-full",
          // Only after the toggle has been used: the first paint never moves. `visibility` is in
          // the list so the sidebar stays visible until it has slid out.
          animated && "transition-[translate,visibility] duration-200 ease-out",
        )}
      >
        <AppSidebarContent />
      </nav>
    </div>
  );
}

/**
 * `main#main`. When the docked sidebar is shown or hidden the page has already been laid out at
 * its new width, so it is put back by half the sidebar's width (how far a centred page shifts)
 * and glides to its new place in step with the sidebar: one transform, no layout per frame.
 * Full-width pages (the workspace) and people who ask for less motion get the new layout at once.
 */
function ShellMain({ children }: { children: ReactNode }) {
  const sidebar = useSidebar();
  const pathname = usePathname();
  const ref = useRef<HTMLElement>(null);
  const docked = sidebar?.docked ?? true;
  const animated = sidebar?.animated ?? false;
  const follows = !FULL_WIDTH_PATHS.includes(pathname);
  const shown = useRef(docked);

  useLayoutEffect(() => {
    if (shown.current === docked) return;
    shown.current = docked;
    const main = ref.current;
    if (!main || !animated || !follows) return;
    if (!window.matchMedia(DOCKED_QUERY).matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const width = document.getElementById("app-sidebar")?.offsetWidth ?? 0;
    if (width === 0) return;

    // A glide that is still running is replaced from where the page is now.
    const current = Number.parseFloat(getComputedStyle(main).translate) || 0;
    for (const animation of main.getAnimations()) {
      if (animation.id === FOLLOW_ANIMATION) animation.cancel();
    }
    const from = current + (docked ? -width / 2 : width / 2);
    main.animate(
      { translate: [`${from}px 0`, "0 0"] },
      { id: FOLLOW_ANIMATION, duration: DURATION.panel * 1000, easing: EASE_CSS },
    );
  }, [docked, animated, follows]);

  return (
    <main
      ref={ref}
      id="main"
      tabIndex={-1}
      className="flex min-h-0 min-w-0 flex-1 flex-col focus:outline-none"
    >
      {children}
    </main>
  );
}

function MobileSidebar() {
  const sidebar = useSidebar();
  if (!sidebar) return null;
  return (
    <Sheet open={sidebar.sheetOpen} onOpenChange={sidebar.setSheetOpen}>
      <SheetContent
        id="app-sidebar-sheet"
        side="left"
        className="gap-0 overflow-y-auto bg-sidebar p-0 scrollbar-thin data-[side=left]:w-[min(20rem,88vw)] lg:hidden"
      >
        <SheetTitle className="sr-only">Sidebar</SheetTitle>
        <nav aria-label="Sidebar" className="flex min-h-full flex-col pt-12">
          <AppSidebarContent onNavigate={() => sidebar.setSheetOpen(false)} />
        </nav>
      </SheetContent>
    </Sheet>
  );
}
