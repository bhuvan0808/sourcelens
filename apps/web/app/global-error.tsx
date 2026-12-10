"use client";

import "./globals.css";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";

/**
 * Shown when the root layout itself fails, so it replaces that layout: it brings its own <html>,
 * <body> and stylesheet. The layout's web fonts are not loaded here; the font tokens fall back to
 * the system sans. Like error.tsx, it shows no error text (it may contain document content), only
 * the opaque digest that matches the server log.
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
        <main className="mx-auto flex w-full max-w-xl flex-col items-center gap-5 px-gutter py-16 text-center md:py-24">
          <LogoMark height={40} />
          <h1 className="type-display text-foreground">SourceLens could not load</h1>
          <p className="type-reading text-foreground-soft">
            Something went wrong on our side. Your documents are not affected. Try again in a
            moment.
          </p>
          <div className="mt-2">
            <Button onClick={() => retry()}>Try again</Button>
          </div>
          {digest && <p className="type-meta text-muted-foreground">Reference {digest}</p>}
        </main>
      </body>
    </html>
  );
}
