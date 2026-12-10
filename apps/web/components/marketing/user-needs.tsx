import { PLAN_LIMITS } from "@sourcelens/shared";
import Link from "next/link";
import type { ReactNode } from "react";

import { SectionHeading } from "@/components/common/rule";
import { formatCount } from "@/lib/format";

/*
 * The six user needs from the brief, quoted as IMPLEMENTATION.md 2.2 records them (set with
 * typographic apostrophes), each beside the mechanism that answers it. The mechanisms follow the
 * decision record: privacy terms from DECISIONS.md 2.6, flags from 7.5. The Document Brief is not
 * offered as the answer to need 5, because the instruction flags no longer depend on it.
 */

const LINK = "text-primary underline decoration-1 underline-offset-3 hover:decoration-2";

const NEEDS: readonly { theme: string; quote: string; answer: ReactNode }[] = [
  {
    theme: "Trustworthy answers",
    quote: "A wrong answer is worse than no answer, and I need to see where each answer came from.",
    answer:
      "Each sentence passes three checks before anything is shown: code, a judge model from a different company, and a last check that its sources are still current. Every citation opens the page with the cited lines highlighted. When nothing survives the checks, you see “Not found in your documents” and the closest passages, not a guess.",
  },
  {
    theme: "Privacy",
    quote:
      "My documents are private. Nobody else should ever see them, or anything taken from them.",
    answer:
      "Row-level security on every table, a private file store, and “not found” for anything that is not yours. Models are reached through OpenRouter, only at providers that do not train on your text, and free providers run only if you allow them. Logs hold IDs and counts, never text.",
  },
  {
    theme: "Versions",
    quote: "I often upload a newer version. I can’t have answers coming from the old one.",
    answer:
      "The current version keeps answering until the new one is ready. One database transaction then makes the new version current, and the old passages are purged. Saved answers from the old version are labelled with it, and every answer is rechecked against the current version just before it is shown.",
  },
  {
    theme: "Long PDFs and tables",
    quote: "My files are long PDFs full of tables, not neat text.",
    answer: `Up to ${formatCount(PLAN_LIMITS.user.maxPages)} pages a document (${formatCount(PLAN_LIMITS.guest.maxPages)} for guests). The layout is rebuilt from the position of every word, each table row is stored with its column headers, and every number in an answer must appear in the text it cites. Pages that could not be read are listed.`,
  },
  {
    theme: "Documents you did not write",
    quote: "Half my documents were written by other people. I don’t always know what’s in them.",
    answer:
      "Document text is handled as data, never as instructions. The models are given no tools, so nothing in a document can make them search, fetch or act. Text that tries to instruct an AI is flagged on the document, with its page numbers.",
  },
  {
    theme: "Deletion",
    quote: "When I delete something, I expect it to be gone.",
    answer: (
      <>
        Access ends in the same transaction as your confirmation. A purge then removes the file,
        pages, passages, embeddings, brief and every saved answer that cited the document, and
        writes a receipt with the counts. The privacy page lists{" "}
        <Link href="/privacy#cannot-reach" className={LINK}>
          what deletion cannot reach
        </Link>
        .
      </>
    ),
  },
];

export function UserNeeds() {
  return (
    <section aria-labelledby="needs-title">
      <SectionHeading number="02" id="needs-title">
        Six needs, in the users’ words
      </SectionHeading>
      <p className="mt-6 max-w-measure type-reading text-muted-foreground">
        The brief behind SourceLens set out six needs in its users’ own words. Here is what answers
        each one.
      </p>
      <ul className="mt-8 border-b border-rule">
        {NEEDS.map((need) => (
          <li
            key={need.theme}
            className="grid gap-x-12 gap-y-5 border-t border-rule py-8 lg:grid-cols-12"
          >
            <div className="lg:col-span-7">
              <h3 className="type-label text-muted-foreground">{need.theme}</h3>
              <blockquote className="mt-3 max-w-measure type-quote text-foreground">
                <p>“{need.quote}”</p>
              </blockquote>
            </div>
            <div className="lg:col-span-5">
              <p className="type-label text-muted-foreground">What answers it</p>
              <p className="mt-3 max-w-measure type-ui text-foreground">{need.answer}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
