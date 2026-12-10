import type { ReactNode } from "react";

import { MarketingHeader } from "@/components/shell/marketing-header";
import { SiteFooter } from "@/components/shell/site-footer";

/**
 * The static pages (/how-it-works, /privacy): the top bar without the sidebar, the page, the
 * footer. Prerendered, so they carry no nonce: their links into the app are full page loads.
 */
export default function MarketingLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex min-h-dvh flex-col">
      <MarketingHeader />
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
