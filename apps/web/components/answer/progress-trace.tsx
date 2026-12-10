"use client";

import NumberFlow from "@number-flow/react";
import { CheckIcon, CircleDotIcon } from "lucide-react";
import type { ReactNode } from "react";

import { type StepLine, stepTimingMs } from "@/components/answer/steps";
import { Trace, TraceDescription, TraceIcon, TraceLine } from "@/components/ui/trace";
import { formatCount, formatDuration, pageList, pluralize } from "@/lib/format";

type CountRenderer = (value: number) => ReactNode;

/**
 * A count that rolls to its new value (NumberFlow, which follows the reduced-motion setting).
 * Screen readers get the plain number. The fill colour is set on the number itself so the
 * running step's shimmer, which makes its own text transparent, never hides the digits.
 */
const liveCount: CountRenderer = (value) => (
  <>
    <span className="sr-only">{formatCount(value)}</span>
    <NumberFlow
      value={value}
      locales="en-GB"
      aria-hidden="true"
      className="[-webkit-text-fill-color:currentColor]"
    />
  </>
);

const staticCount: CountRenderer = (value) => formatCount(value);

function noun(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

/** IMPLEMENTATION.md 14.3 "Progress": real steps with the counts the server reported. */
function stepTitle(line: StepLine, count: CountRenderer): ReactNode {
  const counts = line.counts;
  switch (line.key) {
    case "plan":
      return "Understanding the question";
    case "search":
      if (line.round > 1) return "Searching again";
      if (counts.documents === undefined) return "Searching your documents";
      return (
        <>
          Searching {count(counts.documents)} {noun(counts.documents, "document")}
        </>
      );
    case "read": {
      const where =
        counts.pageNumbers && counts.pageNumbers.length > 0
          ? ` on ${pageList(counts.pageNumbers)}`
          : counts.pages !== undefined && counts.pages > 0
            ? ` on ${pluralize(counts.pages, "page")}`
            : "";
      if (counts.passages === undefined) return `Reading passages${where}`;
      return (
        <>
          Reading {count(counts.passages)} {noun(counts.passages, "passage")}
          {where}
        </>
      );
    }
    case "write":
      return "Writing a cited answer";
    case "check":
      if (counts.claims === undefined) return "Checking the statements";
      return (
        <>
          Checking {count(counts.claims)} {noun(counts.claims, "statement")}
        </>
      );
    case "recheck":
      return "Confirming the sources are still current";
    default:
      return null;
  }
}

/** The count in `meta` beside a step: queries for a search, removals for a check. */
function stepDetail(line: StepLine, count: CountRenderer): ReactNode {
  const counts = line.counts;
  if (line.key === "search" && counts.queries !== undefined && counts.queries > 0) {
    return (
      <>
        {count(counts.queries)} {noun(counts.queries, "query", "queries")}
      </>
    );
  }
  if (line.key === "check" && counts.removed !== undefined) {
    return <>{count(counts.removed)} removed</>;
  }
  return null;
}

/**
 * The live progress of one question (DESIGN.md section 5, "Progress trace"): a vertical list on a
 * 1 px rule, a status glyph, a label in `ui-sm` and counts in `meta`. Only the running step
 * shimmers, and not while the tab is hidden (`paused`). New lines are announced politely.
 */
export function ProgressTrace({ lines, paused }: { lines: readonly StepLine[]; paused: boolean }) {
  return (
    <div
      aria-live="polite"
      aria-relevant="additions text"
      className="max-w-measure border-l border-rule py-0.5 pl-4"
    >
      <Trace>
        {lines.length === 0 ? (
          <TraceLine status={paused ? undefined : "running"} className="items-start">
            <TraceIcon className="mt-px">
              <CircleDotIcon />
            </TraceIcon>
            <span data-slot="trace-title" className="min-w-0 motion-reduce:shimmer-none">
              Sending the question
            </span>
          </TraceLine>
        ) : (
          lines.map((line) => {
            const running = line.status === "running";
            const detail = stepDetail(line, liveCount);
            return (
              <TraceLine
                key={line.id}
                status={running && !paused ? "running" : undefined}
                className="items-start"
              >
                <TraceIcon className="mt-px">
                  {running ? <CircleDotIcon /> : <CheckIcon />}
                </TraceIcon>
                <span data-slot="trace-title" className="min-w-0 motion-reduce:shimmer-none">
                  {stepTitle(line, liveCount)}
                </span>
                {detail ? <TraceDescription className="mt-px">{detail}</TraceDescription> : null}
              </TraceLine>
            );
          })
        )}
      </Trace>
    </div>
  );
}

/** The finished steps of a run, with each step's time from the `done` event when it was sent. */
export function StepList({
  lines,
  timingsMs,
}: {
  lines: readonly StepLine[];
  timingsMs: Readonly<Record<string, number>> | null;
}) {
  return (
    <ol className="flex w-full min-w-0 flex-col gap-2">
      {lines.map((line) => {
        const detail = stepDetail(line, staticCount);
        const ms = stepTimingMs(lines, line, timingsMs);
        return (
          <li key={line.id} className="flex min-w-0">
            <TraceLine className="items-start">
              <TraceIcon className="mt-px">
                <CheckIcon />
              </TraceIcon>
              <span data-slot="trace-title" className="min-w-0">
                {stepTitle(line, staticCount)}
              </span>
              {detail ? <TraceDescription className="mt-px">{detail}</TraceDescription> : null}
              {ms !== null ? (
                <TraceDescription className="mt-px">{formatDuration(ms)}</TraceDescription>
              ) : null}
            </TraceLine>
          </li>
        );
      })}
    </ol>
  );
}
