import { PLAN_LIMITS } from "@sourcelens/shared";
import type { Metadata } from "next";
import Link from "next/link";

import { PageContainer, PageHeader } from "@/components/common/page-header";
import { SectionHeading } from "@/components/common/rule";
import { AnswerFlowDiagram } from "@/components/marketing/answer-flow-diagram";
import { ANSWER_STEPS } from "@/components/marketing/answer-steps";
import { type RuledItem, RuledList } from "@/components/marketing/ruled-list";
import { type StepItem, StepList } from "@/components/marketing/step-list";
import { formatCount } from "@/lib/format";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "How SourceLens reads your PDFs, finds passages and checks every sentence before showing it.",
};

const LINK = "text-primary underline decoration-1 underline-offset-3 hover:decoration-2";

const ANSWER_LIST: readonly StepItem[] = ANSWER_STEPS.map((step) => ({
  title: step.title,
  tags: step.layer ? [step.kind, `Layer ${step.layer}`] : [step.kind],
  body: step.body,
}));

/** The three trust layers (IMPLEMENTATION.md 8.4, DECISIONS.md 5.4 to 5.6). */
const CHECKS: readonly RuledItem[] = [
  {
    lead: "Code checks, layer 1.",
    body: "Exact and repeatable. They catch citations to passages that were never sent and numbers that do not appear in the source, and they make sure every quote you see is the stored text, not the model’s copy of it. No wording in a document can argue with them.",
  },
  {
    lead: "An independent judge, layer 2.",
    body: "Catches what code cannot: a sentence that cites the right passage but claims more than it says. It always comes from a different company than the writer, so no model marks its own work. It is a filter, not a proof, which is why it sits between two checks made by code.",
  },
  {
    lead: "A lifecycle recheck, layer 3.",
    body: "Catches change. A document can be replaced or deleted while an answer is being written; the recheck makes sure nothing is shown from a version that is no longer current.",
  },
];

/** Ingestion (IMPLEMENTATION.md 7.1 and 7.2, run as DECISIONS.md 7.1 describes). */
const INGEST_LIST: readonly StepItem[] = [
  {
    title: "Validate",
    tags: ["Code"],
    body: `Checks the file’s size, that it really is a PDF and is not encrypted, and its page count: up to ${formatCount(PLAN_LIMITS.user.maxPages)} pages, or ${formatCount(PLAN_LIMITS.guest.maxPages)} for guests.`,
  },
  {
    title: "Read",
    tags: ["Code"],
    body: "Extracts the text layer page by page, with the position of every word. Images are never decoded.",
  },
  {
    title: "Rebuild the layout",
    tags: ["Code"],
    body: "Groups words into lines, blocks and headings, drops headers and footers that repeat from page to page, and finds tables by their aligned columns, scoring each table for confidence.",
  },
  {
    title: "Report coverage",
    tags: ["Code"],
    body: "Records what was and was not read: scanned or empty pages, tables read with low confidence, and pages whose text tries to instruct an AI. The report is shown with the document.",
  },
  {
    title: "Split into passages",
    tags: ["Code"],
    body: "Cuts the text at block and sentence boundaries into passages of about 320 tokens. Each table row is stored with its column headers, so a number never loses its label.",
  },
  {
    title: "Embed",
    tags: ["Embedding model"],
    body: "Turns each passage into a vector with bge-small-en-v1.5 on Cloudflare Workers AI, so search can match meaning as well as exact words.",
  },
  {
    title: "Publish",
    tags: ["Code"],
    body: "Makes the new version current in one database transaction. Until then the old version answers; from then on only the new one is searched, and the old version’s file, pages and passages are purged.",
  },
  {
    title: "Brief",
    tags: ["Model"],
    body: "When the paid quota allows, writes a summary, key facts and suggested questions, each checked by code and an independent judge like an answer. Asking never waits for it.",
  },
];

/** A version's states (IMPLEMENTATION.md 7 and 9.1), with "superseded" in the interface's word. */
const VERSION_STATES = [
  { state: "Uploading", note: "The file goes straight to private storage." },
  { state: "Queued", note: "Waiting its turn: one document is processed at a time." },
  { state: "Processing", note: "The steps listed here, with progress shown as they run." },
  { state: "Ready", note: "Answers come from this version." },
  { state: "Replaced", note: "A newer version is live, so this one no longer answers." },
  { state: "Purged", note: "Its file, pages and passages are gone. A short record stays." },
] as const;

/** What code keeps from the models (CLAUDE.md invariants 1, 7, 8 and 11; DECISIONS.md 3.5). */
const NEVER: readonly RuledItem[] = [
  {
    lead: "Chooses whose documents are searched.",
    body: "The scope comes from your sign-in, and the database enforces it.",
  },
  {
    lead: "Uses tools.",
    body: "Models receive text and return text. Nothing in a document can make them search, fetch or act.",
  },
  {
    lead: "Takes instructions from a document.",
    body: "Document text is passed as quoted data between markers, and text that tries to instruct an AI is flagged.",
  },
  {
    lead: "Decides what happens next.",
    body: "Searching again, giving up and revealing an answer are rules in code.",
  },
  {
    lead: "Supplies the evidence you see.",
    body: "Titles, page numbers and quotes come from the database.",
  },
  {
    lead: "Checks its own work.",
    body: "The judge always comes from a different company than the writer.",
  },
];

export default function HowItWorksPage() {
  return (
    <PageContainer>
      <PageHeader
        eyebrow="How it works"
        title="Every sentence is checked before you see it"
        description="SourceLens finds the passages that answer your question, drafts an answer from them and checks every sentence before showing it. When the checks fail, it says so instead of guessing."
      />

      <section aria-labelledby="answer" className="mt-10">
        {/* The header's rule already sits directly above this first section. */}
        <SectionHeading number="01" id="answer" className="border-t-0 pt-0">
          From question to answer
        </SectionHeading>
        <p className="mt-6 max-w-measure type-reading text-foreground">
          A question passes through ten steps. Code runs seven of them. A model runs the other
          three, and none of the three can choose what happens next. While it runs you see each step
          and its counts; the answer appears only at the end.
        </p>
        <div className="mt-8 grid gap-10 lg:grid-cols-12 lg:gap-12">
          <AnswerFlowDiagram className="self-start lg:sticky lg:top-8 lg:col-span-5 lg:col-start-8 lg:row-start-1" />
          <StepList steps={ANSWER_LIST} className="lg:col-span-7 lg:col-start-1 lg:row-start-1" />
        </div>
      </section>

      <section aria-labelledby="checks" className="mt-16">
        <SectionHeading number="02" id="checks">
          Three checks, and why
        </SectionHeading>
        <p className="mt-6 max-w-measure type-reading text-foreground">
          A citation proves that a passage exists, not that it says what the sentence claims. So
          each sentence passes three checks, and each one catches what the others miss.
        </p>
        <RuledList items={CHECKS} className="mt-6" />

        <h3 className="mt-12 type-title text-foreground">Why no answer beats a wrong one</h3>
        <div className="mt-4 flex max-w-measure flex-col gap-4 type-reading text-muted-foreground">
          <p>
            A wrong answer with a citation looks just like a right one. Nothing prompts you to check
            it, and the cost of acting on it falls on you. “Not found in your documents” costs you a
            minute, and the closest passages are listed so you can look for yourself.
          </p>
          <p>
            So a run that does not end in a checked answer ends in a plain statement of what
            happened, such as “not found” or “could not be checked”. Never in a guess.
          </p>
          <p>
            Weaker models get stricter checks, not looser ones. When a free model writes the answer,
            every sentence needs a quote that is found in its source, and there is no second round.
            If no judge from another company is available, you are told the answer could not be
            checked.
          </p>
        </div>
      </section>

      <section aria-labelledby="ingestion" className="mt-16">
        <SectionHeading number="03" id="ingestion">
          From PDF to passages
        </SectionHeading>
        <p className="mt-6 max-w-measure type-reading text-foreground">
          Uploading a PDF starts a job that runs in short steps and picks up from its last
          checkpoint if it is interrupted. When you replace a document, the current version keeps
          answering until the new one is ready.
        </p>
        <div className="mt-8 grid gap-10 lg:grid-cols-12 lg:gap-12">
          <StepList steps={INGEST_LIST} className="lg:col-span-7" />
          <aside
            aria-labelledby="version-states"
            className="self-start border-t border-rule-strong pt-5 lg:col-span-5"
          >
            <h3 id="version-states" className="type-label text-muted-foreground">
              A version’s life
            </h3>
            <ol className="mt-4">
              {VERSION_STATES.map((item) => (
                <li
                  key={item.state}
                  className="relative grid grid-cols-[1.5rem_minmax(0,1fr)] pb-4 before:absolute before:top-2 before:-bottom-2 before:left-[4.5px] before:w-px before:bg-rule-strong last:pb-0 last:before:hidden"
                >
                  <span
                    aria-hidden="true"
                    className="relative mt-1 size-2.5 border border-rule-strong bg-background"
                  />
                  <div className="min-w-0">
                    <p className="type-ui font-medium text-foreground">{item.state}</p>
                    <p className="type-ui-sm text-muted-foreground">{item.note}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="mt-5 max-w-measure type-ui-sm text-muted-foreground">
              If processing fails, the version is marked failed with the reason, and the previous
              version keeps answering.
            </p>
          </aside>
        </div>
      </section>

      <section aria-labelledby="never" className="mt-16">
        <SectionHeading number="04" id="never">
          What a model never does
        </SectionHeading>
        <RuledList items={NEVER} className="mt-6" />
      </section>

      <p className="mt-16 border-t border-rule pt-4 type-ui text-muted-foreground">
        Read next:{" "}
        <Link href="/privacy" className={LINK}>
          what happens to your documents
        </Link>
      </p>
    </PageContainer>
  );
}
