"use client";

import { PLAN_LIMITS } from "@sourcelens/shared";
import {
  ChevronDownIcon,
  LibraryIcon,
  LoaderCircleIcon,
  LogOutIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  UserRoundIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { isCurrentPath } from "@/components/shell/nav-link";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AuthActionError, linkGoogle, useSignOut } from "@/lib/auth/client";
import { viewerLabel } from "@/lib/auth/viewer";
import { useViewer } from "@/lib/auth/viewer-context";

const MENU_LINKS = [
  { href: "/library", label: "Library", icon: LibraryIcon },
  { href: "/receipts", label: "Receipts", icon: ReceiptIcon },
  { href: "/account", label: "Account", icon: UserRoundIcon },
] as const;

function initialOf(label: string): string {
  return label.trim().charAt(0).toUpperCase() || "?";
}

/**
 * The account menu at the right of the top bar: an initial avatar (a "Guest" badge for guests),
 * who is signed in, Library, Receipts, Account, "Keep your workspace: link Google" for guests, and
 * Sign out. A guest is asked to confirm, because a guest session cannot be resumed: for a guest
 * the item reads "Sign out…" (it opens the dialog), and the dialog's button keeps its label and
 * shows a spinner while the session ends.
 */
export function UserMenu() {
  const viewer = useViewer();
  const pathname = usePathname();
  const { signOut, pending } = useSignOut();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const label = viewerLabel(viewer);

  const handleLinkGoogle = async () => {
    try {
      await linkGoogle(`${window.location.pathname}${window.location.search}`);
    } catch (error) {
      toast.error(
        error instanceof AuthActionError ? error.message : "Google could not be linked. Try again.",
      );
    }
  };

  const handleSignOut = () => {
    if (viewer.isGuest) setConfirmOpen(true);
    else void signOut();
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 gap-1.5 px-1.5"
              aria-label={`Account menu, signed in as ${label}`}
            />
          }
        >
          <span
            aria-hidden="true"
            className="flex size-7 items-center justify-center rounded-full bg-primary type-ui-sm font-semibold text-primary-foreground"
          >
            {initialOf(label)}
          </span>
          {viewer.isGuest && <Badge className="hidden sm:inline-flex">Guest</Badge>}
          <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <div className="flex flex-col gap-0.5 px-2.5 py-2">
            <p className="truncate type-ui font-medium text-foreground">
              {viewer.isGuest ? "Guest session" : label}
            </p>
            <p className="truncate type-meta text-muted-foreground">
              {viewer.isGuest
                ? `Kept ${PLAN_LIMITS.guest.workspaceDays} days after last use`
                : (viewer.email ?? "Signed in with Google")}
            </p>
          </div>
          <DropdownMenuSeparator />

          <DropdownMenuGroup>
            {MENU_LINKS.map((item) => {
              const current = isCurrentPath(pathname, item.href);
              const Icon = item.icon;
              return (
                <DropdownMenuLinkItem
                  key={item.href}
                  render={<Link href={item.href} />}
                  aria-current={current ? "page" : undefined}
                  className="aria-[current=page]:bg-primary-soft aria-[current=page]:font-medium"
                >
                  <Icon aria-hidden="true" className="text-muted-foreground" />
                  {item.label}
                </DropdownMenuLinkItem>
              );
            })}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />

          {viewer.isGuest && (
            <>
              <DropdownMenuItem onClick={handleLinkGoogle}>
                <ShieldCheckIcon aria-hidden="true" className="text-muted-foreground" />
                Keep your workspace: link Google
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onClick={handleSignOut} disabled={pending}>
            <LogOutIcon aria-hidden="true" className="text-muted-foreground" />
            {viewer.isGuest ? "Sign out…" : pending ? "Signing out…" : "Sign out"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out of the guest session?</AlertDialogTitle>
            <AlertDialogDescription>
              A guest session cannot be opened again after you sign out. Its documents are deleted{" "}
              {PLAN_LIMITS.guest.workspaceDays} days after you last used them. To keep them, link a
              Google account first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              aria-busy={pending || undefined}
              onClick={() => {
                void signOut();
              }}
            >
              {pending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  data-icon="inline-start"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <LogOutIcon aria-hidden="true" data-icon="inline-start" />
              )}
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
