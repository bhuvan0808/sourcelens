"use client";

import "./globals.css";
import { Button } from "@/components/ui/button";

/**
 * Shown when the root layout itself fails, so it replaces that layout: it brings its own <html>,
 * <body> and stylesheet. The layout's web fonts are not loaded here; the font tokens fall back to
 * the system serif and sans. Like error.tsx, it shows no error text (it may contain document
 * content), only the opaque digest that matches the server log.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  return (
    <html lang="en-GB">
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <title>Something went wrong · SourceLens</title>
        <main className="mx-auto w-full max-w-page px-gutter py-16 md:py-24">
          <p className="mb-4 type-label text-muted-foreground">Error</p>
          <h1 className="type-display text-foreground">SourceLens could not load</h1>
          <p className="mt-4 max-w-measure type-reading text-muted-foreground">
            Something went wrong on our side. Your documents are not affected. Try again in a
            moment.
          </p>
          <div className="mt-8">
            <Button onClick={() => retry()}>Try again</Button>
          </div>
          {digest && <p className="mt-8 type-meta text-muted-foreground">Reference {digest}</p>}
        </main>
      </body>
    </html>
  );
}
