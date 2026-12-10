"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

/**
 * Small subscriptions to browser state. Each returns the server value during server rendering
 * and hydration, then the real one, so the first client render matches the HTML.
 */

/** Whether a media query matches; null until the browser has answered (server and hydration). */
export function useMediaQuery(query: string): boolean | null {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore<boolean | null>(
    subscribe,
    () => window.matchMedia(query).matches,
    () => null,
  );
}

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** False while the browser reports no network connection. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** False while the tab is hidden; the progress shimmer stops then (DESIGN.md 7.1). */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState !== "hidden",
    () => true,
  );
}

/**
 * Whether an element's content box is at least `min` px wide; null until it is measured. Only
 * the answer is kept, so resizing re-renders the caller only when the answer changes.
 */
export function useFitsWidth(element: HTMLElement | null, min: number): boolean | null {
  const [fits, setFits] = useState<boolean | null>(null);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFits(entry.contentRect.width >= min);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, min]);
  return fits;
}
