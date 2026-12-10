"use client";

import { createContext, type ReactNode, useContext } from "react";

import type { Viewer } from "@/lib/auth/viewer";

const ViewerContext = createContext<Viewer | null>(null);

/**
 * Provided by the (app) layout after it has verified the session on the server, and by the
 * (home) layout with null when signed out (the same tree either way, so a refresh after a guest
 * sign-in keeps the page mounted).
 */
export function ViewerProvider({
  viewer,
  children,
}: {
  viewer: Viewer | null;
  children: ReactNode;
}) {
  return <ViewerContext.Provider value={viewer}>{children}</ViewerContext.Provider>;
}

/** The signed-in viewer. Only inside the (app) route group, where a session is guaranteed. */
export function useViewer(): Viewer {
  const viewer = useContext(ViewerContext);
  if (!viewer) {
    throw new Error("useViewer is only available inside the signed-in (app) layout.");
  }
  return viewer;
}

/** The viewer, or null outside the (app) route group. */
export function useOptionalViewer(): Viewer | null {
  return useContext(ViewerContext);
}
