import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { HeaderSlotProvider } from "@/components/shell/header-slot";
import { SiteHeader } from "@/components/shell/site-header";
import { PATHNAME_HEADER, signInHref } from "@/lib/auth/paths";
import { getViewer } from "@/lib/auth/server";
import { ViewerProvider } from "@/lib/auth/viewer-context";

/**
 * Signed-in pages. proxy.ts already redirects signed-out visitors; this check is the second
 * line, and it is the one that hands the verified viewer to the client (`useViewer`).
 */
export default async function AppLayout({ children }: Readonly<{ children: ReactNode }>) {
  const viewer = await getViewer();
  if (!viewer) {
    const path = (await headers()).get(PATHNAME_HEADER);
    redirect(signInHref(path));
  }

  return (
    <ViewerProvider viewer={viewer}>
      <HeaderSlotProvider>
        <div className="flex min-h-dvh flex-col">
          <SiteHeader />
          <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col focus:outline-none">
            {children}
          </main>
        </div>
      </HeaderSlotProvider>
    </ViewerProvider>
  );
}
