import type { ReactNode } from "react";

import { MarketingHeader } from "@/components/shell/marketing-header";
import { SiteFooter } from "@/components/shell/site-footer";

/** Public pages: the marketing header, the page, then the midnight footer band. */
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
