import { cn } from "cn";
import type { ReactNode } from "react";

import { Rule } from "@/components/common/rule";
import { formatCount, formatDateTime } from "@/lib/format";

/*
 * An example deletion receipt for the privacy page, set like a till slip (DESIGN.md 5, "Receipt"):
 * mono throughout, dashed rules, counts right-aligned. The counts are the worked example in
 * IMPLEMENTATION.md 9.2; the recipients follow DECISIONS.md 8.11. Fixed values, so it renders the
 * same on the server and in the browser.
 */

const REQUESTED_AT = "2026-12-09T14:01:00Z";
const COMPLETED_AT = "2026-12-09T14:02:00Z";

const COUNTS: readonly { label: string; count: number }[] = [
  { label: "Files", count: 1 },
  { label: "Versions", count: 2 },
  { label: "Pages", count: 214 },
  { label: "Passages", count: 538 },
  { label: "Saved answers", count: 6 },
];

const RECIPIENTS = [
  "OpenAI, through OpenRouter",
  "Google, through OpenRouter",
  "Cloudflare Workers AI (every passage, zero retention)",
] as const;

function Line({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt>{term}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

export function ReceiptSpecimen({ className }: { className?: string }) {
  return (
    <figure className={cn("w-full max-w-md", className)}>
      <div className="rounded-2xl border border-border bg-card px-5 py-4 type-meta text-foreground shadow-card">
        <div className="flex items-baseline justify-between gap-4">
          <p className="type-label">Deletion receipt</p>
          <p className="type-label text-muted-foreground">Example</p>
        </div>

        <Rule variant="dashed" className="my-3" />
        <dl className="flex flex-col gap-1">
          <Line term="Requested">
            <time dateTime={REQUESTED_AT}>{formatDateTime(REQUESTED_AT)}</time>
          </Line>
          <Line term="Completed">
            <time dateTime={COMPLETED_AT}>{formatDateTime(COMPLETED_AT)}</time>
          </Line>
        </dl>

        <Rule variant="dashed" className="my-3" />
        <dl className="flex flex-col gap-1">
          {COUNTS.map((row) => (
            <Line key={row.label} term={row.label}>
              {formatCount(row.count)}
            </Line>
          ))}
        </dl>

        <Rule variant="dashed" className="my-3" />
        <p className="text-muted-foreground">Text from this document was sent to</p>
        <ul className="mt-1 flex flex-col gap-1">
          {RECIPIENTS.map((recipient) => (
            <li key={recipient}>{recipient}</li>
          ))}
        </ul>

        <Rule variant="dashed" className="my-3" />
        <p className="text-muted-foreground">Counts and times only. No title, no text.</p>
      </div>
      <figcaption className="mt-2 type-ui-sm text-muted-foreground">
        An example with made-up counts. A real receipt lists your own.
      </figcaption>
    </figure>
  );
}
