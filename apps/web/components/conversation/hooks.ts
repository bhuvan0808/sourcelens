"use client";

import { onlineManager } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

function subscribeOnline(onChange: () => void): () => void {
  return onlineManager.subscribe(() => onChange());
}

/** Whether the browser reports a connection (React Query pauses its fetches while it does not). */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => onlineManager.isOnline(),
    () => true,
  );
}

function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** True while the tab is hidden, so the one looping animation can stop (DESIGN.md 7.1). */
export function useDocumentHidden(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.hidden,
    () => false,
  );
}

/**
 * A message for a polite live region. Setting the same text twice still announces it: the
 * region is emptied first and filled a moment later.
 */
export function useAnnouncer(): [string, (message: string) => void] {
  const [message, setMessage] = useState("");
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const announce = useCallback((next: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    setMessage("");
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setMessage(next);
    }, 80);
  }, []);

  return [message, announce];
}
