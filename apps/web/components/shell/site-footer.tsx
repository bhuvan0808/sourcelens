import { ExternalLinkIcon } from "lucide-react";
import Link from "next/link";

import { BRAND_DESCRIPTION, SOURCE_CODE_URL } from "@/components/brand/brand";
import { Logo } from "@/components/brand/logo";
import { DocumentLink } from "@/components/shell/document-link";

type FooterLink = {
  href: string;
  label: string;
  /** "static": a prerendered page (next/link). "document": a page with a nonce policy, loaded as
   *  a new document (DocumentLink), because the footer also sits on the static pages. */
  kind: "static" | "document" | "external";
};

const COLUMNS: ReadonlyArray<{ title: string; links: readonly FooterLink[] }> = [
  {
    title: "Tools",
    links: [
      { href: "/?tool=chat", label: "Chat with documents", kind: "document" },
      { href: "/?tool=summary", label: "Summary", kind: "document" },
      { href: "/?tool=flashcards", label: "Flashcards", kind: "document" },
      { href: "/?tool=slides", label: "Slides", kind: "document" },
      { href: "/?tool=writer", label: "AI Writer", kind: "document" },
      { href: "/?tool=research", label: "Research", kind: "document" },
    ],
  },
  {
    title: "Sources",
    links: [
      { href: "/?new=1", label: "PDF and Office files", kind: "document" },
      { href: "/?source=web", label: "Web pages", kind: "document" },
      { href: "/?source=youtube", label: "YouTube videos", kind: "document" },
      { href: "/?source=text", label: "Pasted text", kind: "document" },
    ],
  },
  {
    title: "Product",
    links: [
      { href: "/how-it-works", label: "How it works", kind: "static" },
      { href: "/privacy", label: "Privacy", kind: "static" },
      { href: "/library", label: "Library", kind: "document" },
      { href: "/receipts", label: "Receipts", kind: "document" },
    ],
  },
  {
    title: "Project",
    links: [{ href: SOURCE_CODE_URL, label: "Source code", kind: "external" }],
  },
];

/** At least 24 px tall, and 44 by 44 px on coarse pointers. Each row was already 24 px (its line box). */
const LINK_CLASS =
  "inline-flex min-h-6 items-center rounded-sm type-ui text-muted-foreground hover:text-foreground hover:underline hover:decoration-1 hover:underline-offset-3 pointer-coarse:min-h-11 pointer-coarse:min-w-11";

function FooterAnchor({ link }: { link: FooterLink }) {
  if (link.kind === "external") {
    return (
      <a
        href={link.href}
        target="_blank"
        rel="noopener noreferrer"
        className={`${LINK_CLASS} inline-flex items-center gap-1.5`}
      >
        {link.label}
        <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    );
  }
  const Component = link.kind === "static" ? Link : DocumentLink;
  return (
    <Component href={link.href} className={LINK_CLASS}>
      {link.label}
    </Component>
  );
}

/**
 * The site footer (DESIGN.md section 7): on "/" below the fold, and on /how-it-works and /privacy.
 * Never in the workspace. The logo, one sentence, four link columns, the copyright line. No
 * ratings, no social icons: the only external link is the source code.
 */
export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto grid w-full max-w-page gap-10 px-gutter py-12 md:grid-cols-12 md:py-16">
        <div className="flex flex-col gap-4 md:col-span-4">
          <DocumentLink
            href="/"
            className="inline-flex w-fit items-center rounded-md focus-ring pointer-coarse:min-h-11"
          >
            <Logo height={28} />
          </DocumentLink>
          <p className="max-w-xs type-ui text-muted-foreground">{BRAND_DESCRIPTION}</p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-4 md:col-span-8">
          {COLUMNS.map((column) => (
            <div key={column.title}>
              <h2 className="type-label text-foreground">{column.title}</h2>
              <ul className="mt-3 flex flex-col gap-2.5">
                {column.links.map((link) => (
                  <li key={link.href} className="flex">
                    <FooterAnchor link={link} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="border-t border-border">
        <p className="mx-auto w-full max-w-page px-gutter py-5 type-ui-sm text-muted-foreground">
          © 2026 SourceLens
        </p>
      </div>
    </footer>
  );
}
