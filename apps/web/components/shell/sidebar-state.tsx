"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import {
  readSidebarCookie,
  SIDEBAR_COOKIE,
  sidebarCookieString,
  sidebarOpenFromCookie,
} from "@/components/shell/sidebar-cookie";

/**
 * The left sidebar's state (DESIGN.md section 7).
 * - From 1024 px it is docked; the top bar's toggle shows or hides it, and the choice is kept in
 *   the "sl-sidebar" cookie ("open" | "closed", SameSite=Lax, a year). The server layouts read
 *   it and pass `initialDocked`, so the first render is already right: no flash after load.
 * - Below 1024 px it is a sheet from the left; the same toggle opens it.
 */

const CHANGE_EVENT = "sl-sidebar-change";
/** Where an earlier version kept the choice; read once and moved into the cookie. */
const LEGACY_STORAGE_KEY = SIDEBAR_COOKIE;
/** Tailwind's `lg` breakpoint, where the sidebar docks. */
export const DOCKED_QUERY = "(min-width: 1024px)";

function readDocked(fallback: boolean): boolean {
  const value = readSidebarCookie(document.cookie);
  return value === null ? fallback : sidebarOpenFromCookie(value);
}

function writeDocked(open: boolean) {
  // biome-ignore lint/suspicious/noDocumentCookie: one fixed, non-secret preference built by sidebarCookieString; the Cookie Store API is not in every browser we support.
  document.cookie = sidebarCookieString(open, window.location.protocol === "https:");
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

function subscribeWidth(onChange: () => void) {
  const query = window.matchMedia(DOCKED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function readDockedWidth(): boolean {
  return window.matchMedia(DOCKED_QUERY).matches;
}

interface SidebarContextValue {
  /** The docked sidebar is shown (1024 px and up). */
  docked: boolean;
  /** The mobile sheet is open (below 1024 px). */
  sheetOpen: boolean;
  setSheetOpen: (open: boolean) => void;
  /** What the top bar's toggle does: docks or undocks from 1024 px, opens the sheet below. */
  toggle: () => void;
  /** The sidebar is visible at the current width (the toggle's aria-expanded). */
  expanded: boolean;
}

const SidebarContext = createContext<SidebarContextValue | null>(null);

export function SidebarProvider({
  children,
  initialDocked = true,
}: {
  children: ReactNode;
  /** What the server read from the cookie: hydration starts from it, so nothing moves on load. */
  initialDocked?: boolean;
}) {
  // The server's value while hydrating; the cookie itself afterwards (a page restored by the
  // back button may carry an older server value).
  const docked = useSyncExternalStore(
    subscribe,
    () => readDocked(initialDocked),
    () => initialDocked,
  );
  const dockedWidth = useSyncExternalStore(subscribeWidth, readDockedWidth, () => true);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Widening the window past 1024 px docks the sidebar: close the sheet (and its overlay).
  useEffect(() => {
    if (dockedWidth) setSheetOpen(false);
  }, [dockedWidth]);

  // Once: a choice an earlier version kept in localStorage moves into the cookie.
  useEffect(() => {
    try {
      const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacy === null) return;
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      if (readSidebarCookie(document.cookie) === null) writeDocked(sidebarOpenFromCookie(legacy));
    } catch {
      // Storage can be off (private mode): nothing to move.
    }
  }, []);

  const toggle = useCallback(() => {
    if (readDockedWidth()) writeDocked(!readDocked(initialDocked));
    else setSheetOpen((open) => !open);
  }, [initialDocked]);

  const expanded = dockedWidth ? docked : sheetOpen;
  const value = useMemo(
    () => ({ docked, sheetOpen, setSheetOpen, toggle, expanded }),
    [docked, sheetOpen, toggle, expanded],
  );
  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

/** The sidebar state, or null outside the app shell (static pages have no sidebar). */
export function useSidebar(): SidebarContextValue | null {
  return useContext(SidebarContext);
}
