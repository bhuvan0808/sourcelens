import { PLAN_LIMITS } from "@sourcelens/shared";
import type { Metadata } from "next";
import Link from "next/link";

import { MonoMeta } from "@/components/common/mono-meta";
import { PageContainer, PageHeader } from "@/components/common/page-header";
import { PrivacyParties } from "@/components/marketing/privacy-parties";
import { ReceiptSpecimen } from "@/components/marketing/receipt-specimen";
import { type RuledItem, RuledList } from "@/components/marketing/ruled-list";
import { SectionTitle } from "@/components/marketing/section-title";
import { formatDate, pluralize } from "@/lib/format";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What SourceLens stores, who can read it, which AI providers see it, and how deletion works.",
};

/*
 * Sources: DECISIONS.md 2.6 (parties and terms, replacing IMPLEMENTATION.md 11.2 and the AI
 * provider bullet of 11.3), 3.5 and 3.7 (free providers and consent), 8.11 (receipt recipients);
 * IMPLEMENTATION.md 9.1 to 9.3 (replacing and deleting) and 11.3 (what deletion cannot reach).
 * State only what those sections say: no retention period, region or certification beyond them.
 */

const UPDATED = "2026-12-10";
const GUEST = PLAN_LIMITS.guest;
const LINK = "text-link underline decoration-1 underline-offset-3 hover:decoration-2";

const CONTENTS = [
  { id: "in-short", label: "In short" },
  { id: "recipients", label: "Who receives what" },
  { id: "free-providers", label: "Free providers" },
  { id: "deleting", label: "What deleting removes" },
  { id: "cannot-reach", label: "What deleting cannot reach" },
  { id: "signing-in", label: "Signing in" },
] as const;

const IN_SHORT: readonly RuledItem[] = [
  {
    lead: "Your documents are yours.",
    body: "No other account can open them, search them or see anything taken from them. Asking for something that is not yours returns “not found”.",
  },
  {
    lead: "By default, no AI provider trains on your text.",
    body: "Your question, recent turns of the conversation and the passages selected to answer it go through OpenRouter, only to providers that do not train on them. Some may keep text to check for abuse.",
  },
  {
    lead: "Free providers need your permission.",
    body: "Free AI providers, which may keep or review text, are used only if you switch them on, or for the public sample documents.",
  },
  {
    lead: "Web pages and videos you add.",
    body: "A web page is fetched by our server from its site, so the site sees a request from SourceLens, not from you. A YouTube link goes to Google Gemini’s free tier, which writes the transcript, and only after you allow Gemini. Word, PowerPoint and other files are converted in your browser, so only their text is sent.",
  },
  {
    lead: "Every answer names its models.",
    body: "Each answer records which provider and model wrote it, and which checked it.",
  },
  {
    lead: "No content in logs.",
    body: "Our logs hold IDs, counts and timings, never document text, questions or answers. There is no analytics, error-tracking or tracing service.",
  },
  {
    lead: "Deleting removes what came from a document.",
    body: (
      <>
        A deleted document stops being searchable at once. Then its file, text, passages and every
        saved answer that cited it are purged, and you get a receipt. A few things are out of reach;{" "}
        <Link href="#cannot-reach" className={LINK}>
          “What deleting cannot reach” lists them
        </Link>
        .
      </>
    ),
  },
];

const FREE_PERMISSIONS: readonly RuledItem[] = [
  {
    lead: "Groq and OpenRouter’s free models.",
    body: "One permission covers both, and asks you to confirm you are 18 or older. Neither trains on your text; both may keep it to check for abuse.",
  },
  {
    lead: "Google Gemini’s free tier.",
    body: "A second permission, with Google’s own warning, offered only where Google allows it. Google may use the text to improve its products and human reviewers may read it, so do not allow it for sensitive, confidential or personal documents.",
  },
];

/** The purge order of IMPLEMENTATION.md 9.2. */
const PURGE_ORDER = [
  "every saved answer that cited it",
  "its passages and their embeddings",
  "its pages",
  "its brief",
  "the file of every version, then a check that none is left",
  "its version records and the document itself",
] as const;

const CANNOT_REACH: readonly RuledItem[] = [
  {
    lead: "Copies you made.",
    body: "Anything you downloaded or copied out of SourceLens.",
  },
  {
    lead: "Text a provider kept.",
    body: "Requests an AI host kept to detect abuse stay with that host for its own period: up to 90 days for prompts Google’s safety checks flag, and up to 30 days for Groq’s logs. Anything sent to Google Gemini’s free tier stays with Google. The receipt names who received text from the document.",
  },
  {
    lead: "Provider logs.",
    body: "Supabase keeps API and database logs for 1 day, and Vercel keeps runtime logs for a limited time set by its plan. They expire on the provider’s schedule, not when you delete. SourceLens writes no document text, questions or answers to its own logs, and never puts document text or questions in URLs.",
  },
  {
    lead: "Backups.",
    body: "The current database plan takes none, so purged data is gone. If that changes, this page will say so.",
  },
];

export default function PrivacyPage() {
  return (
    <PageContainer>
      <PageHeader
        className="border-b-0 pb-0"
        eyebrow="Privacy"
        title="What happens to your documents"
        description="What is stored, who receives it, what deleting removes, and what deleting cannot reach."
        actions={
          <MonoMeta
            items={[
              <span key="updated">
                Updated <time dateTime={UPDATED}>{formatDate(UPDATED)}</time>
              </span>,
            ]}
          />
        }
      />

      <nav aria-label="On this page" className="mt-8">
        <ol className="flex flex-wrap gap-2">
          {CONTENTS.map((item) => (
            <li key={item.id}>
              <Link
                href={`#${item.id}`}
                className="inline-flex h-8 items-center rounded-full border border-border-strong px-3 type-ui-sm text-foreground-soft transition-colors duration-150 hover:bg-hover hover:text-foreground pointer-coarse:h-11"
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ol>
      </nav>

      <section aria-labelledby="in-short" className="mt-12">
        <SectionTitle id="in-short">In short</SectionTitle>
        <RuledList items={IN_SHORT} className="mt-6" />
      </section>

      <section aria-labelledby="recipients" className="mt-16">
        <SectionTitle id="recipients">Who receives what</SectionTitle>
        <div className="mt-6 flex max-w-measure flex-col gap-4 type-reading text-foreground">
          <p>
            Every company that receives your data, what it receives, the terms that apply and what
            remains after you delete. The terms are summarised from each provider’s published
            policies, which may change.
          </p>
          <p className="text-muted-foreground">
            The developer who runs SourceLens can reach the database and file store with
            administrator access, as the operator of any hosted service can.
          </p>
        </div>
        <PrivacyParties className="mt-10" />
      </section>

      <section aria-labelledby="free-providers" className="mt-16">
        <SectionTitle id="free-providers">Free AI providers need your permission</SectionTitle>
        <p className="mt-6 max-w-measure type-reading text-foreground">
          When the day’s paid quota runs out, SourceLens can keep answering with free AI providers.
          Their terms are weaker, so they run only after you allow them, in two separate steps:
        </p>
        <RuledList items={FREE_PERMISSIONS} className="mt-6" />
        <div className="mt-6 flex max-w-measure flex-col gap-4 type-reading text-muted-foreground">
          <p>
            You are asked the first time it matters, and you can switch either permission off at any
            time in your account settings. Every answer names the provider and model that wrote it
            and the one that checked it, and an answer from a free provider says how that provider
            may keep the text.
          </p>
          <p>
            The sample documents are public, so free providers may answer questions about them
            without asking. They receive your question exactly as you typed it, with no earlier
            turns of the conversation, and passages from the samples. Do not type personal details
            there.
          </p>
          <p>
            Free providers get the same three checks, with a stricter rule on quotes.{" "}
            <Link href="/how-it-works#checks" className={LINK}>
              How the checks work
            </Link>
          </p>
        </div>
      </section>

      <section aria-labelledby="deleting" className="mt-16">
        <SectionTitle id="deleting">What deleting removes</SectionTitle>
        <div className="mt-6 grid gap-10 lg:grid-cols-12 lg:gap-12">
          <div className="flex flex-col gap-4 type-reading text-foreground lg:col-span-7">
            <p className="max-w-measure">
              Deleting a document takes effect at once. In the same database transaction as your
              confirmation, it stops being searchable, its file can no longer be opened and links to
              its citations stop working. A purge then removes, in this order:
            </p>
            <ol className="max-w-measure list-decimal pl-6 marker:text-muted-foreground">
              {PURGE_ORDER.map((step) => (
                <li key={step} className="pl-1">
                  {step}
                </li>
              ))}
            </ol>
            <p className="max-w-measure">
              Each step is retried until it is confirmed, and only then is the receipt written.
              Until then it shows as pending.
            </p>
            <p className="max-w-measure">
              The receipt holds counts and times, never the document’s title or any of its text. It
              also names the companies that received text from the document, so you know where a
              provider’s own retention may still apply.
            </p>
          </div>
          <ReceiptSpecimen className="self-start lg:col-span-5" />
        </div>

        <div className="mt-10 grid gap-4 lg:grid-cols-3">
          <div className="rounded-2xl border border-border bg-card p-5">
            <h3 className="type-reading font-medium text-foreground">Deleting your account</h3>
            <p className="mt-2 max-w-measure type-ui text-muted-foreground">
              It runs the same purge for every document, then removes your conversations, usage
              records and receipts, and finally the account itself. You confirm by typing, and your
              sign-in is checked again first.
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-card p-5">
            <h3 className="type-reading font-medium text-foreground">Guest workspaces</h3>
            <p className="mt-2 max-w-measure type-ui text-muted-foreground">
              A guest workspace is deleted the same way, {pluralize(GUEST.workspaceDays, "day")}{" "}
              after its last use.
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-card p-5">
            <h3 className="type-reading font-medium text-foreground">Replacing is not deleting</h3>
            <p className="mt-2 max-w-measure type-ui text-muted-foreground">
              When a new version goes live, the old version’s file, pages and passages are purged. A
              short record stays: its number, a fingerprint of the file and its dates. Saved answers
              that cited it keep their quotes, labelled with that version. Deleting the document
              removes those too.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="cannot-reach" className="mt-16">
        <SectionTitle id="cannot-reach">What deleting cannot reach</SectionTitle>
        <RuledList items={CANNOT_REACH} className="mt-6" />
      </section>

      <section aria-labelledby="signing-in" className="mt-16">
        <SectionTitle id="signing-in">Signing in</SectionTitle>
        <p className="mt-6 max-w-measure type-reading text-foreground">
          Continue with Google uses Google only to sign you in. Try as guest runs Cloudflare’s
          Turnstile check in your browser, then creates an anonymous workspace. It holds up to{" "}
          {pluralize(GUEST.maxDocuments, "document")} and is deleted{" "}
          {pluralize(GUEST.workspaceDays, "day")} after its last use.
        </p>
      </section>
    </PageContainer>
  );
}
