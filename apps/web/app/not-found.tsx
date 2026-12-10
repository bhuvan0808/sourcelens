import { HouseIcon } from "lucide-react";
import type { Metadata } from "next";

import { LogoMark } from "@/components/brand/logo";
import { DocumentLink } from "@/components/shell/document-link";
import { MarketingHeader } from "@/components/shell/marketing-header";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Not found" };

/**
 * Prerendered, so it carries no nonce: links into the app are full page loads (DocumentLink).
 */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <MarketingHeader />
      <main id="main" tabIndex={-1} className="flex flex-1 items-center focus:outline-none">
        <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-5 px-gutter py-16 text-center">
          <LogoMark height={40} title="" />
          <p className="type-label text-muted-foreground">Error 404</p>
          <h1 className="type-display text-foreground">This page does not exist</h1>
          <p className="type-reading text-foreground-soft">
            The address may be mistyped, or the page was moved or deleted.
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-3">
            <Button nativeButton={false} render={<DocumentLink href="/" />}>
              <HouseIcon aria-hidden="true" data-icon="inline-start" />
              Go home
            </Button>
            <Button
              variant="outline"
              nativeButton={false}
              render={<DocumentLink href="/library" />}
            >
              Your library
            </Button>
          </div>
        </div>
      </main>
    </div>
  );
}
