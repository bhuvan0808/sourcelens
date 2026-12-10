import type { Metadata } from "next";
import Link from "next/link";

import { PageContainer } from "@/components/common/page-header";
import { DocumentLink } from "@/components/shell/document-link";
import { Wordmark } from "@/components/shell/wordmark";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-rule">
        <div className="mx-auto flex h-14 w-full max-w-page items-center px-gutter">
          <Wordmark href="/" />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        <PageContainer className="py-16 md:py-24">
          <p className="mb-4 type-label text-muted-foreground">404</p>
          <h1 className="type-display text-foreground">This page does not exist</h1>
          <p className="mt-4 max-w-measure type-reading text-muted-foreground">
            The address may be mistyped, or the page was moved or deleted.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button nativeButton={false} render={<DocumentLink href="/library" />}>
              Go to your library
            </Button>
            <Button variant="outline" nativeButton={false} render={<Link href="/" />}>
              Home page
            </Button>
          </div>
        </PageContainer>
      </main>
    </div>
  );
}
