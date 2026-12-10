import { cookies } from "next/headers";
import type { ReactNode } from "react";

import { AppShell } from "@/components/shell/app-shell";
import { SIDEBAR_COOKIE, sidebarOpenFromCookie } from "@/components/shell/sidebar-cookie";
import { getViewer } from "@/lib/auth/server";
import { ViewerProvider } from "@/lib/auth/viewer-context";

/**
 * "/" is the home for everyone, inside the app shell. Signed out, the sidebar shows the sign-in
 * card and nothing calls the API; signed in (Google or guest), it lists the person's chats and
 * documents. Reading the session makes this route render per request, which is also what lets
 * proxy.ts give it a nonce policy (lib/security/csp.ts): it can show the person's chat titles.
 */
export default async function HomeLayout({ children }: Readonly<{ children: ReactNode }>) {
  // Always the same tree (a null viewer when signed out), so router.refresh() after a guest
  // sign-in updates the shell without remounting an import in progress.
  const viewer = await getViewer();
  const sidebarOpen = sidebarOpenFromCookie((await cookies()).get(SIDEBAR_COOKIE)?.value);
  return (
    <ViewerProvider viewer={viewer}>
      <AppShell sidebarOpen={sidebarOpen}>{children}</AppShell>
    </ViewerProvider>
  );
}
