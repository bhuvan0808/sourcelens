"use client";

import { PageContainer } from "@/components/common/page-header";
import { DocumentLink } from "@/components/shell/document-link";
import { Button } from "@/components/ui/button";

/**
 * Last-resort boundary for a page that failed to render. Shows no error text (it may contain
 * document content); the digest is an opaque reference that matches the server log.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  return (
    <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
      <PageContainer className="py-16 md:py-24">
        <p className="mb-4 type-label text-muted-foreground">Error</p>
        <h1 className="type-display text-foreground">This page could not be shown</h1>
        <p className="mt-4 max-w-measure type-reading text-muted-foreground">
          Something went wrong on our side. Your documents are not affected. Try again, or go back
          to your library.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button onClick={retry}>Try again</Button>
          <Button variant="outline" nativeButton={false} render={<DocumentLink href="/library" />}>
            Go to your library
          </Button>
        </div>
        {digest && <p className="mt-8 type-meta text-muted-foreground">Reference {digest}</p>}
      </PageContainer>
    </main>
  );
}
