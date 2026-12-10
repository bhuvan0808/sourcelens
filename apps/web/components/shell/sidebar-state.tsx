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

/**
 * The left sidebar's state (DESIGN.md section 7).
 * - From 1024 px it is docked; the top bar's toggle shows or hides it, and the choice is kept in
 *   localStorage ("sl-sidebar": "open" | "closed"). The server always renders it open, so a
 *   person who closed it sees it close right after the page loads.
 * - Below 1024 px it is a sheet from the left; the same toggle opens it.
 */

const STORAGE_KEY = "sl-sidebar";
const CHANGE_EVENT = "sl-sidebar-change";
/** Tailwind's `lg` breakpoint, where the sidebar docks. */
export const DOCKED_QUERY = "(min-width: 1024px)";

function readDocked(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "closed";
  } catch {
    return true;
  }
}

function writeDocked(open: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, open ? "open" : "closed");
  } catch {
    // Storage can be off (private mode): the choice then lasts for this page only.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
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

export function SidebarProvider({ children }: { children: ReactNode }) {
  const docked = useSyncExternalStore(subscribe, readDocked, () => true);
  const dockedWidth = useSyncExternalStore(subscribeWidth, readDockedWidth, () => true);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Widening the window past 1024 px docks the sidebar: close the sheet (and its overlay).
  useEffect(() => {
    if (dockedWidth) setSheetOpen(false);
  }, [dockedWidth]);

  const toggle = useCallback(() => {
    if (readDockedWidth()) writeDocked(!readDocked());
    else setSheetOpen((open) => !open);
  }, []);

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
