"use client";

import { onlineManager } from "@tanstack/react-query";
import { WifiOffIcon } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";

import { StatusLine } from "@/components/common/status-line";

function subscribe(onChange: () => void): () => void {
  return onlineManager.subscribe(() => onChange());
}

/** Whether the browser reports a connection (React Query pauses fetches while it does not). */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => onlineManager.isOnline(),
    () => true,
  );
}

/**
 * Said once, politely, when the connection drops; polling resumes by itself when it returns.
 * The live region is always present (and empty while online), so `className` spaces the notice
 * only when it shows.
 */
export function OfflineNotice({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  const online = useOnline();
  return (
    <div role="status" aria-live="polite">
      {!online && (
        <StatusLine tone="caution" icon={WifiOffIcon} className={className}>
          {children ?? "You are offline. This page will update when the connection returns."}
        </StatusLine>
      )}
    </div>
  );
}
