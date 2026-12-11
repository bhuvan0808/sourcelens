"use client";

import type { BriefFlag } from "@sourcelens/shared";
import { cn } from "cn";
import { FileWarningIcon, ShieldAlertIcon, TableIcon } from "lucide-react";

import { HIT_AREA_INLINE, HIT_AREA_SMALL } from "@/components/answer/hit-area";
import { StatusLine } from "@/components/common/status-line";
import { flagSentence } from "@/components/workspace/document-status";
import { formatCount } from "@/lib/format";

const MAX_PAGE_REFS = 8;

/**
 * "p. 9" or "pp. 9, 12 and 3 more", each number a control that opens its page in the reader. A
 * number is a few pixels wide, so its hit area is larger than it looks (answer/hit-area.ts).
 */
export function PageRefs({
  pages,
  onOpenPage,
}: {
  pages: readonly number[];
  onOpenPage: (page: number) => void;
}) {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const shown = sorted.slice(0, MAX_PAGE_REFS);
  const more = sorted.length - shown.length;
  return (
    <>
      {sorted.length === 1 ? "p. " : "pp. "}
      {shown.map((page, index) => (
        <span key={page}>
          {index > 0 && ", "}
          <button
            type="button"
            aria-label={`Open page ${page}`}
            onClick={() => onOpenPage(page)}
            className={cn(
              "cursor-pointer text-primary underline decoration-1 underline-offset-3 hover:decoration-2",
              shown.length === 1 ? HIT_AREA_SMALL : HIT_AREA_INLINE,
            )}
          >
            {page}
          </button>
        </span>
      ))}
      {more > 0 && ` and ${formatCount(more)} more`}
    </>
  );
}

/**
 * One document flag in words (document-status.ts `flagSentence`). Text that tries to instruct an
 * AI also says where: "See p. 9.", the page numbers opening the page.
 */
export function FlagLine({
  flag,
  onOpenPage,
}: {
  flag: BriefFlag;
  onOpenPage: (page: number) => void;
}) {
  const icon =
    flag.kind === "instructions_to_ai"
      ? ShieldAlertIcon
      : flag.kind === "scanned_pages"
        ? FileWarningIcon
        : TableIcon;
  return (
    <StatusLine tone="caution" icon={icon} as="div">
      <span className="text-foreground">
        {flagSentence(flag)}
        {flag.kind === "instructions_to_ai" && flag.pages.length > 0 && (
          <>
            {" See "}
            <PageRefs pages={flag.pages} onOpenPage={onOpenPage} />.
          </>
        )}
      </span>
    </StatusLine>
  );
}
