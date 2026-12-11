"use client";

import { PanelLeftIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import type { ComponentProps } from "react";

import { Logo } from "@/components/brand/logo";
import { DocumentLink } from "@/components/shell/document-link";
import { useHeaderSlotRef } from "@/components/shell/header-slot";
import { useSidebar } from "@/components/shell/sidebar-state";
import { UserMenu } from "@/components/shell/user-menu";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOptionalViewer } from "@/lib/auth/viewer-context";

/**
 * The 56 px top bar (DESIGN.md section 7): night, a hairline below, sticky.
 * Left: the sidebar toggle (app shell only), the logo as one link to "/", and "New".
 * Middle: the page's slot (`HeaderSlot`, app shell only). Right: "Sign in" and "Get started"
 * when signed out; the account menu when signed in.
 *
 * `variant="public"` is for the static pages (/how-it-works, /privacy): no toggle and no slot,
 * and every link is a full page load, because the destinations carry a nonce policy
 * (components/shell/document-link.tsx).
 */
export function TopBar({ variant = "app" }: { variant?: "app" | "public" }) {
  const viewer = useOptionalViewer();
  const isApp = variant === "app";
  const AnyLink = isApp ? Link : DocumentLink;

  // h-14 sits on the header itself, border included, so --top-bar-height (3.5rem) is exact: a
  // full-height page (h-app) plus this bar is the viewport, not 1 px more.
  return (
    <header className="sticky top-0 z-40 h-14 border-b border-border bg-background">
      <div className="flex h-full items-center gap-2 px-3 sm:gap-3 sm:px-4">
        {isApp && <SidebarToggle />}
        <AnyLink
          href="/"
          className="flex shrink-0 items-center justify-center rounded-md p-1 focus-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          {/* The mark alone under 640 px, the full logo above (BRAND.md minimum sizes). The
              hidden one leaves the accessibility tree, so the link's name is "SourceLens". */}
          <Logo markOnly height={24} className="sm:hidden" />
          <Logo height={26} className="hidden sm:block" />
        </AnyLink>
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<AnyLink href="/?new=1" />}
          className="ml-1"
        >
          <PlusIcon aria-hidden="true" data-icon="inline-start" />
          New
        </Button>

        {isApp ? <HeaderSlotTarget /> : <div className="min-w-0 flex-1" />}

        {!isApp && (
          <nav aria-label="About SourceLens" className="hidden items-center gap-1 md:flex">
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<Link href="/how-it-works" />}
            >
              How it works
            </Button>
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<Link href="/privacy" />}
            >
              Privacy
            </Button>
          </nav>
        )}

        {viewer ? (
          <UserMenu />
        ) : (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<AnyLink href="/sign-in" />}
              className="hidden sm:inline-flex"
            >
              Sign in
            </Button>
            <Button size="sm" nativeButton={false} render={<AnyLink href="/sign-in" />}>
              <span className="sm:hidden">Sign in</span>
              <span className="hidden sm:inline">Get started</span>
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}

function HeaderSlotTarget() {
  const slotRef = useHeaderSlotRef();
  return (
    <div
      ref={slotRef}
      data-slot="header-slot"
      className="flex min-w-0 flex-1 items-center gap-3 px-1"
    />
  );
}

function SidebarToggle(props: ComponentProps<"button">) {
  const sidebar = useSidebar();
  if (!sidebar) return null;
  const label = "Show or hide the sidebar";
  // From 1024 px the toggle shows the docked sidebar; below, it opens the sheet.
  const controls = sidebar.dockedWidth ? "app-sidebar" : "app-sidebar-sheet";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-controls={controls}
            aria-expanded={sidebar.expanded}
            onClick={sidebar.toggle}
            {...props}
          />
        }
      >
        <PanelLeftIcon aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
