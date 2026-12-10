import { cn } from "cn";
import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter, Outfit } from "next/font/google";
import type { ReactNode } from "react";

import "./globals.css";
import { Providers } from "@/app/providers";
import { BRAND_DESCRIPTION, BRAND_NIGHT, BRAND_SITE_URL } from "@/components/brand/brand";
import { SkipLink } from "@/components/shell/skip-link";

/** Body and interface text (BRAND.md "Typography"): Inter 400, with 500 and 600 for emphasis. */
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

/** Headings, echoing the wordmark: Outfit 600 at -0.02em. */
const outfit = Outfit({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-outfit",
  display: "swap",
});

/** Keyboard keys and code only. */
const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

/**
 * The kit's snippets/head-tags.html, through the metadata API. The icon files are the kit's
 * public/ folder, copied unchanged into apps/web/public. Fonts come from next/font (self-hosted),
 * not the kit's Google Fonts link tag, so the policy needs no font origin.
 */
export const metadata: Metadata = {
  metadataBase: new URL(BRAND_SITE_URL),
  title: {
    template: "%s · SourceLens",
    default: "SourceLens",
  },
  description: BRAND_DESCRIPTION,
  applicationName: "SourceLens",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
  manifest: "/site.webmanifest",
  // Every page shares this card (a page's own `title` does not change `og:title`), so it carries
  // no `url`, which would name the home page everywhere.
  openGraph: {
    type: "website",
    siteName: "SourceLens",
    title: "SourceLens",
    description: BRAND_DESCRIPTION,
    locale: "en_GB",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "SourceLens" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og-image.png"],
  },
};

export const viewport: Viewport = {
  themeColor: BRAND_NIGHT,
  colorScheme: "dark",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-GB" className={cn(inter.variable, outfit.variable, geistMono.variable)}>
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <SkipLink />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
