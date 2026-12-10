import Link from "next/link";

import { DocumentLink } from "@/components/shell/document-link";

/** `Component`: /sign-in is loaded as a new document, so it gets its own policy (see DocumentLink). */
const FOOTER_LINKS = [
  { href: "/how-it-works", label: "How it works", Component: Link },
  { href: "/privacy", label: "Privacy", Component: Link },
  { href: "/sign-in", label: "Sign in", Component: DocumentLink },
] as const;

/** The midnight band at the foot of public pages. Paper text; focus rings switch to paper here. */
export function SiteFooter() {
  return (
    <footer className="bg-midnight text-paper">
      <div className="mx-auto grid w-full max-w-page gap-10 px-gutter py-16 md:grid-cols-12">
        <div className="md:col-span-7">
          <p className="font-serif text-2xl leading-none font-medium tracking-[-0.01em]">
            SourceLens
          </p>
          <p className="mt-4 max-w-measure type-reading text-paper/80">
            Private document Q&amp;A. Every sentence of an answer is checked against its source
            before you see it.
          </p>
          {/* IMPLEMENTATION.md 3.2, point 5: this line, word for word. */}
          <p className="mt-6 max-w-measure type-ui-sm text-paper/80">
            Built for the ViralLens take-home. Not an official ViralLens product.
          </p>
        </div>
        <nav aria-label="Footer" className="md:col-span-4 md:col-start-9">
          <ul className="flex flex-col gap-3 type-ui">
            {FOOTER_LINKS.map(({ Component, ...link }) => (
              <li key={link.href}>
                <Component
                  href={link.href}
                  className="text-paper underline decoration-1 underline-offset-3 hover:decoration-2 focus-visible:outline-paper"
                >
                  {link.label}
                </Component>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
