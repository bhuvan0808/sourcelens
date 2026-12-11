"use client";

import { HouseIcon, RotateCcwIcon } from "lucide-react";

import { LogoMark } from "@/components/brand/logo";
import { DocumentLink } from "@/components/shell/document-link";
import { MarketingHeader } from "@/components/shell/marketing-header";
import { Button } from "@/components/ui/button";

/**
 * Last-resort boundary for a page that failed to render. Shows no error text (it may contain
 * document content); the digest is an opaque reference that matches the server log.
 *
 * It replaces the failed page and its layouts, the app shell included, so it brings the top bar
 * itself (DESIGN.md section 7: the error pages keep the top bar, without the sidebar), like
 * not-found.tsx. An error boundary cannot export metadata, so the tab's title is a React
 * `<title>`, which React hoists into `<head>` ahead of the failed page's own.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  return (
    <div className="flex min-h-dvh flex-col">
      <title>Something went wrong · SourceLens</title>
      <MarketingHeader />
      <main id="main" tabIndex={-1} className="flex flex-1 items-center focus:outline-none">
        <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-5 px-gutter py-16 text-center">
          <LogoMark height={40} title="" />
          <h1 className="type-display text-foreground">This page could not be shown</h1>
          <p className="type-reading text-foreground-soft">
            Something went wrong on our side. Your documents are not affected. Try again, or go back
            to the home page.
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-3">
            <Button onClick={retry}>
              <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
              Try again
            </Button>
            <Button variant="outline" nativeButton={false} render={<DocumentLink href="/" />}>
              <HouseIcon aria-hidden="true" data-icon="inline-start" />
              Go home
            </Button>
          </div>
          {digest && <p className="type-meta text-muted-foreground">Reference {digest}</p>}
        </div>
      </main>
    </div>
  );
}
