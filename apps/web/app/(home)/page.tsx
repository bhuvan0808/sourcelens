import type { Metadata } from "next";
import { Suspense } from "react";

import { FeatureCards, HomeFaq, HowItWorksSteps } from "@/components/home/home-sections";
import { HomeToolCard } from "@/components/import/home-tool-card";
import { SiteFooter } from "@/components/shell/site-footer";

export const metadata: Metadata = {
  title: { absolute: "SourceLens · Chat with any document, video or web page" },
  description:
    "Chat with your documents, videos and web pages. Every sentence of every answer is checked against its source, and the page is one click away.",
};

/**
 * The home for everyone (DESIGN.md section 7): the hero, the tool card, a sample button, four
 * feature cards, three steps, a short FAQ, then the footer. A server component; the tool card is
 * the only client island. No WebGL, canvas, particles or animated blends.
 */
export default function HomePage() {
  return (
    <div className="flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-home flex-col gap-16 px-gutter pt-10 pb-20 md:gap-20 md:pt-16">
        <section aria-labelledby="hero-title" className="flex flex-col gap-10">
          <div className="flex flex-col items-center gap-4 text-center">
            <h1 id="hero-title" className="max-w-3xl type-display-xl text-foreground">
              Chat with any document, video or web page
            </h1>
            <p className="max-w-2xl type-reading text-foreground-soft">
              Every sentence of every answer is checked against its source, and the page is one
              click away.
            </p>
          </div>

          {/* The tool card and the sample action (components/import/home-tool-card.tsx) read the
              URL (?tool, ?source, ?new). */}
          <Suspense fallback={<div className="h-96 rounded-2xl border border-border bg-card" />}>
            <HomeToolCard />
          </Suspense>
        </section>

        <FeatureCards />
        <HowItWorksSteps />
        <HomeFaq />
      </div>
      <SiteFooter />
    </div>
  );
}
