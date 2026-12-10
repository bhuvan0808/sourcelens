import { PLAN_LIMITS } from "@sourcelens/shared";
import {
  ChevronDownIcon,
  FilesIcon,
  type LucideIcon,
  MousePointerClickIcon,
  ReceiptIcon,
  ShieldCheckIcon,
} from "lucide-react";
import Link from "next/link";

/**
 * The home's sections below the tool card (DESIGN.md section 7): four feature cards, three steps
 * and a short FAQ. Server components: nothing here runs in the browser. The FAQ is native
 * <details>, so it opens without script and keeps the find-in-page behaviour.
 */

const FEATURES: ReadonlyArray<{ title: string; body: string; icon: LucideIcon }> = [
  {
    title: "Checked sentences",
    body: "Each sentence is checked against the passage it cites.",
    icon: ShieldCheckIcon,
  },
  {
    title: "Click to the source",
    body: "Citations open the page and highlight the lines.",
    icon: MousePointerClickIcon,
  },
  {
    title: "Any source",
    body: "PDFs, Office files, web pages and YouTube videos.",
    icon: FilesIcon,
  },
  {
    title: "Real deletion",
    body: "Delete a document and get a receipt for what was removed.",
    icon: ReceiptIcon,
  },
];

export function FeatureCards() {
  return (
    <section aria-labelledby="features-title">
      <h2 id="features-title" className="sr-only">
        What SourceLens does
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map((feature) => (
          <li
            key={feature.title}
            className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-card"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary-soft">
              <feature.icon aria-hidden="true" className="size-5 text-foreground" />
            </span>
            <h3 className="font-heading text-base leading-6 font-semibold text-foreground">
              {feature.title}
            </h3>
            <p className="type-ui text-muted-foreground">{feature.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STEPS: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "Add a source",
    body: "Upload a file, paste text, or paste a link to a web page or a YouTube video.",
  },
  {
    title: "Ask or pick a tool",
    body: "Chat, or make a summary, flashcards, slides, a draft or a research note.",
  },
  {
    title: "Check every sentence against its page",
    body: "Each claim carries its citation numbers. Open one to see the cited lines on the page.",
  },
];

export function HowItWorksSteps() {
  return (
    <section aria-labelledby="steps-title" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="steps-title" className="type-title text-foreground">
          How it works
        </h2>
        <Link
          href="/how-it-works"
          className="inline-flex items-center rounded-sm type-ui font-medium text-link underline decoration-1 underline-offset-3 hover:decoration-2 pointer-coarse:min-h-11"
        >
          How answers are checked
        </Link>
      </div>
      <ol className="grid gap-4 md:grid-cols-3">
        {STEPS.map((step, index) => (
          <li key={step.title} className="flex gap-4 rounded-2xl border border-border p-5">
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary type-ui font-semibold text-primary-foreground"
            >
              {index + 1}
            </span>
            <div className="flex flex-col gap-1.5">
              <h3 className="font-heading text-base leading-6 font-semibold text-foreground">
                {step.title}
              </h3>
              <p className="type-ui text-muted-foreground">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const GUEST = PLAN_LIMITS.guest;

const FAQ: ReadonlyArray<{ question: string; answer: string }> = [
  {
    question: "Is my data private?",
    answer:
      "Your files, their text and their search index are stored in a private Supabase project in Tokyo. Questions and the passages they need go to OpenRouter with prompt logging off and no training. Free providers, which may keep or review what they receive, are used only after you agree, or for the built-in samples. Our logs hold no document text, and every answer records which provider and model wrote and checked it.",
  },
  {
    question: "Which files can I use?",
    answer:
      "PDF, Word (.docx), PowerPoint (.pptx), text, Markdown, CSV and HTML files, text you paste, public web pages and public YouTube videos. Every source is laid out as a PDF, so citations open a page and highlight the cited lines the same way for all of them.",
  },
  {
    question: "How are answers checked?",
    answer:
      "Each sentence must cite the passages it uses. Code checks quoted words and numbers against those passages, and a separate model checks that each sentence is supported by what it cites. A sentence that fails is removed, not shown. Titles, page numbers and quotes are taken from the database, never from the model.",
  },
  {
    question: "Can I delete everything?",
    answer: `Yes. Deleting a document removes its files, pages, passages, search index, brief and every saved answer that cited it, then gives you a receipt with counts. You can delete your whole account the same way, and a guest workspace is deleted ${GUEST.workspaceDays} days after its last use. Deletion cannot reach copies a model provider kept under its own terms; the privacy page names each one.`,
  },
];

export function HomeFaq() {
  return (
    <section aria-labelledby="faq-title" className="flex flex-col gap-6">
      <h2 id="faq-title" className="type-title text-foreground">
        Questions
      </h2>
      <div className="divide-y divide-border rounded-2xl border border-border bg-card">
        {FAQ.map((item) => (
          <details key={item.question} className="group">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-2xl px-5 py-4 type-ui font-medium text-foreground focus-ring-inset hover:bg-hover">
              {item.question}
              <ChevronDownIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180"
              />
            </summary>
            <p className="max-w-measure px-5 pb-5 type-ui text-foreground-soft">{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
