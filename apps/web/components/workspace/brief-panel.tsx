"use client";

import type {
  Brief,
  BriefFlag,
  Citation,
  CitedStatement,
  DocumentDetail,
} from "@sourcelens/shared";
import { ClockIcon, XIcon } from "lucide-react";
import { useId } from "react";

import { provenanceText } from "@/components/answer/copy";
import { MonoMeta } from "@/components/common/mono-meta";
import { StatusLine } from "@/components/common/status-line";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { coverageFlags, versionLabel } from "@/components/workspace/document-status";
import { FlagLine } from "@/components/workspace/flag-line";
import { formatCount } from "@/lib/format";
import type { JumpTarget } from "@/lib/jump";

/** The jump key of a brief citation (lib/jump.ts): "brief:" + statement index + ":" + n. */
export function briefJumpKey(statementIndex: number, n: number): string {
  return `brief:${statementIndex}:${n}`;
}

/**
 * The Document Brief (IMPLEMENTATION 7.4, DESIGN.md "Document Brief"): summary and key facts,
 * each statement with superscript numerals that jump the reader, suggested questions as plain
 * links that ask, and flags. Statements are model-written text shown as plain text; titles,
 * pages and quotes behind the numerals are the API's resolved citations (invariant 7). It covers
 * the reader column and keeps its scroll position while hidden.
 */
export function BriefPanel({
  document,
  activeJumpKey,
  onJump,
  onJumpToPage,
  onAsk,
  onClose,
  hidden,
}: {
  document: DocumentDetail;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  /** Opens a page of the active version, which the brief describes, without a highlight. */
  onJumpToPage: (page: number) => void;
  onAsk: (question: string) => void;
  onClose: () => void;
  hidden: boolean;
}) {
  const headingId = useId();
  const brief = document.brief;
  const active = document.activeVersion;
  // The server copies flags from the coverage report (DECISIONS 7.5); reading them from there
  // shows them whatever the brief's status, even when no brief was written.
  const flags = active?.coverage ? coverageFlags(active.coverage) : (brief?.flags ?? []);

  return (
    <section
      aria-labelledby={headingId}
      hidden={hidden}
      className="absolute inset-0 z-10 flex flex-col bg-background"
    >
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-rule pr-2 pl-4">
        <p className="type-label text-muted-foreground">Document brief</p>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <XIcon aria-hidden="true" />
          Close the brief
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex max-w-measure flex-col gap-8 px-6 py-8 md:px-8">
          <header className="flex flex-col gap-2">
            <h2 id={headingId} className="type-title text-foreground">
              {document.title}
            </h2>
            <MonoMeta
              items={[
                active ? versionLabel(active) : null,
                active?.pageCount ? `${formatCount(active.pageCount)} pp` : null,
              ]}
            />
            {brief?.status === "ready" && brief.provenance && (
              <p className="type-meta text-muted-foreground">{provenanceText(brief.provenance)}</p>
            )}
          </header>

          {flags.length > 0 && <BriefFlags flags={flags} onJumpToPage={onJumpToPage} />}

          <BriefBody brief={brief} activeJumpKey={activeJumpKey} onJump={onJump} onAsk={onAsk} />
        </div>
      </div>
    </section>
  );
}

function BriefFlags({
  flags,
  onJumpToPage,
}: {
  flags: readonly BriefFlag[];
  onJumpToPage: (page: number) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="type-label text-muted-foreground">Flags</h3>
      <ul className="flex flex-col gap-3">
        {flags.map((flag) => (
          <li key={flag.kind}>
            <FlagLine flag={flag} onOpenPage={onJumpToPage} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function BriefBody({
  brief,
  activeJumpKey,
  onJump,
  onAsk,
}: {
  brief: Brief | null;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  onAsk: (question: string) => void;
}) {
  if (!brief) {
    return (
      <StatusLine tone="neutral">
        No brief is available for this version. Asking works as usual, and every answer is checked
        against the document.
      </StatusLine>
    );
  }

  switch (brief.status) {
    case "pending":
      return (
        <div role="status" className="flex flex-col gap-4">
          <StatusLine tone="neutral" icon={ClockIcon}>
            Writing the brief. You can already read the document and ask about it; the brief appears
            here when every statement in it has been checked.
          </StatusLine>
          <div aria-hidden="true" className="flex flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
      );
    case "failed":
      return (
        <StatusLine tone="caution">
          The brief could not be written. Reading and asking still work, and every answer is checked
          against the document.
        </StatusLine>
      );
    case "skipped":
      return (
        <StatusLine tone="neutral">
          No brief was written for this version, because today&rsquo;s allowance for briefs was used
          up or paid models were paused. Reading and asking still work.
        </StatusLine>
      );
    case "ready":
      return (
        <BriefContent brief={brief} activeJumpKey={activeJumpKey} onJump={onJump} onAsk={onAsk} />
      );
  }
}

function BriefContent({
  brief,
  activeJumpKey,
  onJump,
  onAsk,
}: {
  brief: Brief;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  onAsk: (question: string) => void;
}) {
  // One index across summary and key facts, so every numeral's jump key is unique.
  const summaryOffset = 0;
  const factsOffset = brief.summary.length;
  const empty =
    brief.summary.length === 0 &&
    brief.keyFacts.length === 0 &&
    brief.suggestedQuestions.length === 0;

  if (empty) {
    return (
      <StatusLine tone="neutral">
        No statement in the brief could be checked against the document, so none is shown. Reading
        and asking still work.
      </StatusLine>
    );
  }

  return (
    <>
      {brief.summary.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="type-label text-muted-foreground">Summary</h3>
          <div className="typeset-answer">
            <p>
              {brief.summary.map((statement, index) => (
                <Statement
                  // biome-ignore lint/suspicious/noArrayIndexKey: statements are fixed for a version and never reordered.
                  key={index}
                  statement={statement}
                  statementIndex={summaryOffset + index}
                  activeJumpKey={activeJumpKey}
                  onJump={onJump}
                  trailingSpace={index < brief.summary.length - 1}
                />
              ))}
            </p>
          </div>
        </div>
      )}

      {brief.keyFacts.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="type-label text-muted-foreground">Key facts</h3>
          <div className="typeset-answer">
            <ul>
              {brief.keyFacts.map((statement, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: statements are fixed for a version and never reordered.
                <li key={index}>
                  <Statement
                    statement={statement}
                    statementIndex={factsOffset + index}
                    activeJumpKey={activeJumpKey}
                    onJump={onJump}
                    trailingSpace={false}
                  />
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {brief.suggestedQuestions.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="type-label text-muted-foreground">Suggested questions</h3>
          <ul className="flex flex-col gap-2">
            {brief.suggestedQuestions.map((question) => (
              <li key={question}>
                <Button
                  variant="link"
                  className="justify-start text-left whitespace-normal"
                  onClick={() => onAsk(question)}
                >
                  {question}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Statement({
  statement,
  statementIndex,
  activeJumpKey,
  onJump,
  trailingSpace,
}: {
  statement: CitedStatement;
  statementIndex: number;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  trailingSpace: boolean;
}) {
  return (
    <>
      {statement.text}
      {statement.citations.map((citation) => {
        const key = briefJumpKey(statementIndex, citation.n);
        return (
          <BriefNumeral
            key={key}
            citation={citation}
            jumpKey={key}
            active={activeJumpKey === key}
            onJump={onJump}
          />
        );
      })}
      {trailingSpace ? " " : null}
    </>
  );
}

/**
 * DESIGN.md "Citation numeral": a superscript indigo numeral that is a real button, named
 * "Source 2: Supplier Agreement, page 14", with a hit area of about 24 by 24 px.
 */
function BriefNumeral({
  citation,
  jumpKey,
  active,
  onJump,
}: {
  citation: Citation;
  jumpKey: string;
  active: boolean;
  onJump: (target: JumpTarget) => void;
}) {
  if (citation.stale) {
    return (
      <span className="px-0.5 type-cite text-muted-foreground">
        <span aria-hidden="true">{citation.n}</span>
        <span className="sr-only">{`Source ${citation.n}, no longer current`}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      data-active={active ? "" : undefined}
      aria-current={active ? "true" : undefined}
      aria-label={`Source ${citation.n}: ${citation.documentTitle}, page ${citation.page}`}
      onClick={() =>
        onJump({
          documentId: citation.documentId,
          versionId: citation.versionId,
          page: citation.page,
          rects: citation.rects,
          key: jumpKey,
        })
      }
      className="relative inline-block cursor-pointer px-0.5 type-cite text-primary after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-[''] hover:bg-accent focus-visible:bg-accent data-active:bg-accent"
    >
      {citation.n}
    </button>
  );
}
