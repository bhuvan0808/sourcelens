"use client";

import type { Answer, Citation } from "@sourcelens/shared";
import { cn } from "cn";
import { useEffect, useId, useRef, useState } from "react";

import { citationJumpKey, citationTarget } from "@/components/answer/citation-numeral";
import { staleText } from "@/components/answer/copy";
import { HIT_AREA_ROW } from "@/components/answer/hit-area";
import { StatusLine } from "@/components/common/status-line";
import { Button } from "@/components/ui/button";
import type { JumpTarget } from "@/lib/jump";

/**
 * DESIGN.md section 5, "Answer", item 3: SOURCES, a numbered list with hanging mono numerals.
 * Each item has a `meta` line (title · v2 · p. 14) and the verified quote, three lines then
 * "More". Titles, versions, pages and quotes are the API's resolved values (invariant 7), shown
 * as plain text. The quote is real text, so the evidence never depends on seeing the PDF.
 */
export function SourceList({
  answer,
  activeJumpKey,
  onJump,
}: {
  answer: Answer;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
}) {
  const citations = [...answer.citations].sort((a, b) => a.n - b.n);
  if (citations.length === 0) return null;

  return (
    <div>
      <h4 className="type-label text-muted-foreground">Sources</h4>
      <ol className="mt-3 flex max-w-measure flex-col gap-3">
        {citations.map((citation) => (
          <SourceItem
            key={citation.n}
            citation={citation}
            messageId={answer.messageId}
            active={activeJumpKey === citationJumpKey(answer.messageId, citation.n)}
            onJump={onJump}
          />
        ))}
      </ol>
    </div>
  );
}

function SourceItem({
  citation,
  messageId,
  active,
  onJump,
}: {
  citation: Citation;
  messageId: string;
  active: boolean;
  onJump: (target: JumpTarget) => void;
}) {
  const stale = staleText(citation);
  const meta = `${citation.documentTitle} · v${citation.versionNo} · p. ${citation.page}`;

  return (
    <li
      data-active={active ? "" : undefined}
      className="grid grid-cols-[1.75rem_minmax(0,1fr)] border-l-2 border-transparent py-1.5 pr-2 data-active:border-primary data-active:bg-accent"
    >
      <span aria-hidden="true" className="pl-2 type-meta text-muted-foreground">
        {citation.n}
      </span>
      <div className="min-w-0">
        {stale ? (
          <p className="type-meta wrap-break-word text-muted-foreground">{meta}</p>
        ) : (
          <button
            type="button"
            data-jump-key={citationJumpKey(messageId, citation.n)}
            aria-current={active ? "true" : undefined}
            aria-label={`Source ${citation.n}: ${citation.documentTitle}, version ${citation.versionNo}, page ${citation.page}`}
            onClick={() => onJump(citationTarget(messageId, citation))}
            className={cn(
              "max-w-full cursor-pointer text-left type-meta wrap-break-word text-primary underline decoration-1 underline-offset-3 hover:decoration-2",
              HIT_AREA_ROW,
            )}
          >
            {meta}
          </button>
        )}
        {stale ? (
          <StatusLine tone="caution" className="mt-1">
            {stale}
          </StatusLine>
        ) : null}
        <SourceQuote text={citation.quote} />
      </div>
    </li>
  );
}

/** The verified quote in `quote` type with the coral evidence mark, clamped to three lines. */
function SourceQuote({ text }: { text: string }) {
  const id = useId();
  const ref = useRef<HTMLQuoteElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || expanded) return;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);

  if (text.trim().length === 0) {
    return (
      <p className="mt-1 type-ui-sm text-muted-foreground">No quote was saved for this source.</p>
    );
  }

  return (
    <div className="mt-1.5">
      <blockquote
        ref={ref}
        id={id}
        className={cn("type-quote wrap-break-word text-foreground", !expanded && "line-clamp-3")}
      >
        <span className="underline decoration-coral decoration-2 underline-offset-[0.25em] [text-decoration-skip-ink:none]">
          {text}
        </span>
      </blockquote>
      {overflows || expanded ? (
        <Button
          variant="link"
          size="xs"
          className="mt-1"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? "Less" : "More"}
        </Button>
      ) : null}
    </div>
  );
}
