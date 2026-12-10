import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { AppShell } from "@/components/shell/app-shell";
import { PATHNAME_HEADER, signInHref } from "@/lib/auth/paths";
import { getViewer } from "@/lib/auth/server";
import { ViewerProvider } from "@/lib/auth/viewer-context";

/**
 * Signed-in pages, inside the app shell (top bar and sidebar; no footer). proxy.ts already
 * redirects signed-out visitors; this check is the second line, and it is the one that hands the
 * verified viewer to the client (`useViewer`, `useOptionalViewer`).
 */
export default async function AppLayout({ children }: Readonly<{ children: ReactNode }>) {
  const viewer = await getViewer();
  if (!viewer) {
    const path = (await headers()).get(PATHNAME_HEADER);
    redirect(signInHref(path));
  }

  return (
    <ViewerProvider viewer={viewer}>
      <AppShell>{children}</AppShell>
    </ViewerProvider>
  );
}
