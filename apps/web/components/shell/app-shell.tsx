"use client";

import { cn } from "cn";
import type { ReactNode } from "react";

import { AppSidebarContent } from "@/components/shell/app-sidebar";
import { HeaderSlotProvider } from "@/components/shell/header-slot";
import { SidebarProvider, useSidebar } from "@/components/shell/sidebar-state";
import { TopBar } from "@/components/shell/top-bar";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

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
          <div className="flex min-h-0 flex-1">
            <DockedSidebar />
            <main
              id="main"
              tabIndex={-1}
              className="flex min-h-0 min-w-0 flex-1 flex-col focus:outline-none"
            >
              {children}
            </main>
          </div>
        </div>
        <MobileSidebar />
      </HeaderSlotProvider>
    </SidebarProvider>
  );
}

function DockedSidebar() {
  const sidebar = useSidebar();
  const open = sidebar?.docked ?? true;
  return (
    <nav
      id="app-sidebar"
      aria-label="Sidebar"
      data-state={open ? "open" : "closed"}
      className={cn(
        "sticky top-14 hidden h-[calc(100dvh-var(--top-bar-height))] w-(--sidebar-width) shrink-0 overflow-y-auto overscroll-contain border-r border-border bg-sidebar scrollbar-thin",
        open && "lg:block",
      )}
    >
      <AppSidebarContent />
    </nav>
  );
}

function MobileSidebar() {
  const sidebar = useSidebar();
  if (!sidebar) return null;
  return (
    <Sheet open={sidebar.sheetOpen} onOpenChange={sidebar.setSheetOpen}>
      <SheetContent
        side="left"
        className="w-[min(20rem,88vw)] gap-0 overflow-y-auto bg-sidebar p-0 scrollbar-thin lg:hidden"
      >
        <SheetTitle className="sr-only">Sidebar</SheetTitle>
        <nav aria-label="Sidebar" className="flex min-h-full flex-col pt-12">
          <AppSidebarContent onNavigate={() => sidebar.setSheetOpen(false)} />
        </nav>
      </SheetContent>
    </Sheet>
  );
}
