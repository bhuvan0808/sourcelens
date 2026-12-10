import { cn } from "cn";
import type { Metadata } from "next";
import { Geist, Geist_Mono, Newsreader } from "next/font/google";
import type { ReactNode } from "react";

import "./globals.css";
import { Providers } from "@/app/providers";
import { SkipLink } from "@/components/shell/skip-link";
import { env } from "@/lib/env";

/** Reading face, with optical sizes (DESIGN.md section 3). */
const newsreader = Newsreader({
  subsets: ["latin"],
  axes: ["opsz"],
  style: ["normal", "italic"],
  variable: "--font-newsreader",
  display: "swap",
});

/** Interface face. */
const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
});

/** Metadata face. */
const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

const description =
  "Ask questions about your PDFs. Every sentence of an answer is checked against its source before you see it.";

export const metadata: Metadata = {
  metadataBase: new URL(env.siteUrl),
  title: {
    template: "%s · SourceLens",
    default: "SourceLens",
  },
  description,
  applicationName: "SourceLens",
  // Text only: there is no share image. Every page shares this card (a page's own `title` does
  // not change `og:title`), so it carries no `url`, which would name the home page everywhere.
  openGraph: {
    type: "website",
    siteName: "SourceLens",
    title: "SourceLens",
    description,
    locale: "en_GB",
  },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-GB" className={cn(newsreader.variable, geist.variable, geistMono.variable)}>
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <SkipLink />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
