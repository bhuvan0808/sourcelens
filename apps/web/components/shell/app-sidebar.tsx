"use client";

import { PLAN_LIMITS } from "@sourcelens/shared";
import {
  GlobeIcon,
  LayersIcon,
  LibraryIcon,
  ListChecksIcon,
  type LucideIcon,
  MessageCircleIcon,
  MonitorPlayIcon,
  PenLineIcon,
  PlusIcon,
  PresentationIcon,
  ReceiptIcon,
  TelescopeIcon,
  UserRoundIcon,
  WrenchIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";

import { isCurrentPath } from "@/components/shell/nav-link";
import { SidebarChats } from "@/components/shell/sidebar/sidebar-chats";
import { SidebarDocuments } from "@/components/shell/sidebar/sidebar-documents";
import { SidebarItem, SidebarSection } from "@/components/shell/sidebar/sidebar-item";
import { Button } from "@/components/ui/button";
import { AuthActionError, linkGoogle } from "@/lib/auth/client";
import { useOptionalViewer } from "@/lib/auth/viewer-context";

/** The home's tools, in tab order. `?tool=` on "/" selects the tab (components/home/tool-card.tsx). */
export const SIDEBAR_TOOLS: ReadonlyArray<{ tool: string; label: string; icon: LucideIcon }> = [
  { tool: "chat", label: "Chat", icon: MessageCircleIcon },
  { tool: "summary", label: "Summary", icon: ListChecksIcon },
  { tool: "flashcards", label: "Flashcards", icon: LayersIcon },
  { tool: "slides", label: "Slides", icon: PresentationIcon },
  { tool: "writer", label: "AI Writer", icon: PenLineIcon },
  { tool: "research", label: "Research", icon: TelescopeIcon },
];

const SIDEBAR_SOURCES: ReadonlyArray<{ source: string; label: string; icon: LucideIcon }> = [
  { source: "youtube", label: "YouTube video", icon: MonitorPlayIcon },
  { source: "web", label: "Web page", icon: GlobeIcon },
];

const ACCOUNT_LINKS = [
  { href: "/library", label: "Library", icon: LibraryIcon },
  { href: "/receipts", label: "Receipts", icon: ReceiptIcon },
  { href: "/account", label: "Account", icon: UserRoundIcon },
] as const;

/**
 * The sidebar's contents (DESIGN.md section 7), shared by the docked sidebar and the mobile sheet:
 * New chat; Chats and Documents (signed in only: no API call without a session); Tools; Sources;
 * then a sign-in card (signed out) or the guest notice (guests), and Library, Receipts, Account.
 */
export function AppSidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const viewer = useOptionalViewer();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const onHome = pathname === "/";
  const currentTool = onHome ? searchParams.get("tool") : null;
  const currentSource = onHome ? searchParams.get("source") : null;

  const handleLinkGoogle = async () => {
    try {
      await linkGoogle(`${window.location.pathname}${window.location.search}`);
    } catch (error) {
      toast.error(
        error instanceof AuthActionError ? error.message : "Google could not be linked. Try again.",
      );
    }
  };

  return (
    <div className="flex min-h-full flex-col gap-5 px-3 pt-3 pb-4">
      <Button
        nativeButton={false}
        render={<Link href="/?new=1" onClick={onNavigate} />}
        className="w-full justify-start"
      >
        <PlusIcon aria-hidden="true" data-icon="inline-start" />
        New chat
      </Button>

      {viewer && <SidebarChats onNavigate={onNavigate} />}
      {viewer && <SidebarDocuments onNavigate={onNavigate} />}

      <SidebarSection id="sidebar-tools" title="Tools" icon={WrenchIcon}>
        <ul className="flex flex-col gap-0.5">
          {SIDEBAR_TOOLS.map((item) => (
            <li key={item.tool}>
              <SidebarItem
                href={`/?tool=${item.tool}`}
                icon={item.icon}
                active={currentTool === item.tool}
                onNavigate={onNavigate}
              >
                {item.label}
              </SidebarItem>
            </li>
          ))}
        </ul>
      </SidebarSection>

      <SidebarSection id="sidebar-sources" title="Sources" icon={GlobeIcon}>
        <ul className="flex flex-col gap-0.5">
          {SIDEBAR_SOURCES.map((item) => (
            <li key={item.source}>
              <SidebarItem
                href={`/?source=${item.source}`}
                icon={item.icon}
                active={currentSource === item.source}
                onNavigate={onNavigate}
              >
                {item.label}
              </SidebarItem>
            </li>
          ))}
        </ul>
      </SidebarSection>

      <div className="mt-auto flex flex-col gap-3 pt-2">
        {!viewer && (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
            <p className="type-ui text-foreground-soft">
              Sign in to keep your chats and documents.
            </p>
            <Button nativeButton={false} render={<Link href="/sign-in" onClick={onNavigate} />}>
              Sign in
            </Button>
          </div>
        )}
        {viewer?.isGuest && (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
            <p className="type-ui-sm text-foreground-soft">
              Guest workspaces are deleted {PLAN_LIMITS.guest.workspaceDays} days after the last
              visit. Sign in with Google to keep yours.
            </p>
            <Button variant="outline" size="sm" onClick={handleLinkGoogle}>
              Sign in with Google
            </Button>
          </div>
        )}
        {viewer && (
          <div>
            <ul aria-label="Your account" className="flex flex-col gap-0.5">
              {ACCOUNT_LINKS.map((item) => (
                <li key={item.href}>
                  <SidebarItem
                    href={item.href}
                    icon={item.icon}
                    active={isCurrentPath(pathname, item.href)}
                    onNavigate={onNavigate}
                  >
                    {item.label}
                  </SidebarItem>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
