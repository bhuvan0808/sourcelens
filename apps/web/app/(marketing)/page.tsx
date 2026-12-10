import { PLAN_LIMITS } from "@sourcelens/shared";
import type { Metadata } from "next";

import { PageContainer } from "@/components/common/page-header";
import { ClosingCall } from "@/components/marketing/closing-call";
import { LiveProof } from "@/components/marketing/live-proof";
import { Principles } from "@/components/marketing/principles";
import { SignInActions } from "@/components/marketing/sign-in-actions";
import { UserNeeds } from "@/components/marketing/user-needs";
import { pluralize } from "@/lib/format";

export const metadata: Metadata = {
  title: { absolute: "SourceLens · Private document Q&A" },
  description:
    "Ask questions about your PDFs. Every sentence of an answer is checked against your documents before you see it, and every citation highlights the lines it came from.",
};

const GUEST = PLAN_LIMITS.guest;

/**
 * The landing page (IMPLEMENTATION.md 14.2 and 14.3): headline, deck, the two ways in, then the
 * live proof, the three principles, the six needs and a closing call. Static and server-rendered;
 * the live proof is the only client island and the only thing that moves.
 */
export default function HomePage() {
  return (
    <PageContainer className="flex flex-col gap-16 md:gap-24">
      <section aria-labelledby="hero-title" className="grid pt-4 md:grid-cols-12 md:pt-8">
        <div className="md:col-span-10 lg:col-span-8">
          <p className="mb-4 type-label text-muted-foreground">Private document Q&amp;A</p>
          <h1 id="hero-title" className="type-display-xl text-foreground">
            Answers you can check against the page.
          </h1>
          <p className="mt-6 max-w-measure type-reading text-muted-foreground">
            Every sentence of an answer is checked against your documents before you see it, and
            every citation highlights the lines it came from.
          </p>
          <SignInActions className="mt-8" />
          <p className="mt-4 max-w-measure type-ui-sm text-muted-foreground">
            No sign-up needed to try it. A guest workspace holds up to{" "}
            {pluralize(GUEST.maxDocuments, "document")} and is deleted{" "}
            {pluralize(GUEST.workspaceDays, "day")} after its last use.
          </p>
        </div>
      </section>

      <section aria-labelledby="proof-title">
        <h2
          id="proof-title"
          className="mb-8 border-t border-rule pt-4 type-label text-muted-foreground"
        >
          An answer beside its source
        </h2>
        <LiveProof />
      </section>

      <Principles />
      <UserNeeds />
      <ClosingCall />
    </PageContainer>
  );
}
