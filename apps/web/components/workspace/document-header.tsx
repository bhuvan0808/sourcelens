"use client";

import type { DocumentDetail, VersionSummary } from "@sourcelens/shared";
import {
  CircleCheckIcon,
  CircleXIcon,
  ClockIcon,
  ExternalLinkIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { HIT_AREA_ROW } from "@/components/answer/hit-area";
import { SOURCE_LABELS, SourceIcon } from "@/components/shell/source-icon";
import { Badge } from "@/components/ui/badge";
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import {
  coverageReport,
  documentPhase,
  pagesInWords,
  stageDetail,
  unreadPagesText,
  versionLabel,
} from "@/components/workspace/document-status";
import { safeExternalUrl } from "@/components/workspace/youtube";
import { formatCount } from "@/lib/format";

/** "Page 7 tries to instruct an AI assistant", "Pages 3 and 9 try to …". */
export function instructionWarning(pages: readonly number[]): string {
  const many = new Set(pages).size > 1;
  return `${pagesInWords(pages)} ${many ? "try" : "tries"} to instruct an AI assistant`;
}

/** Indexing progress as a real bar: pages done of pages total, only when the indexer reports both. */
function IndexingBar({ version, prefix }: { version: VersionSummary; prefix?: string }) {
  const progress = version.progress;
  const total = progress?.pagesTotal ?? null;
  const measured = progress !== null && total !== null && total > 0;
  const value = measured ? Math.min(progress.pagesDone, total) : null;
  return (
    <Progress
      value={value}
      max={measured ? total : 100}
      className="w-full max-w-72 gap-x-2 gap-y-1"
      aria-label={`${prefix ? `${prefix} ` : ""}${stageDetail(version)}`}
    >
      <ProgressLabel className="flex items-center gap-1.5 type-meta font-normal text-foreground-soft">
        <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {prefix ? `${prefix} · ` : ""}
        {stageDetail(version)}
      </ProgressLabel>
      {measured ? (
        <ProgressValue>{() => `${formatCount(value ?? 0)} / ${formatCount(total)}`}</ProgressValue>
      ) : null}
    </Progress>
  );
}

function StatusChip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 type-meta text-foreground-soft">
      {icon}
      <span className="min-w-0">{children}</span>
    </span>
  );
}

/**
 * The line above the viewer (DESIGN.md section 7): the title, where the document came from (with
 * a link to the original web page or video, http and https only, in a new tab), the version on
 * screen, and its status: indexing with a real progress bar, ready with what was read, or a
 * warning such as "Page 7 tries to instruct an AI assistant" that opens the page. Page and zoom
 * controls stay in the viewer's own toolbar.
 */
export function DocumentHeader({
  document,
  version,
  stale,
  onOpenPage,
  actions,
}: {
  document: DocumentDetail;
  /** The version on screen (or the active one, or the pending one). */
  version: VersionSummary | null;
  /** The reader shows a version that has since been replaced. */
  stale: boolean;
  /** Opens a page of the version on screen ("Page 7 tries to …"). */
  onOpenPage: (page: number) => void;
  actions?: ReactNode;
}) {
  const phase = documentPhase(document);
  const external =
    document.sourceKind === "web" || document.sourceKind === "youtube"
      ? safeExternalUrl(document.sourceUrl)
      : null;
  const coverage = version?.coverage ?? null;
  const report = coverageReport(coverage);
  const instructionPages = coverage?.instructionPages ?? [];
  const unread = unreadPagesText(coverage);

  let status: ReactNode = null;
  switch (phase.kind) {
    case "indexing":
      status = <IndexingBar version={phase.version} />;
      break;
    case "replacing":
      status = (
        <IndexingBar version={phase.pending} prefix={`${versionLabel(phase.pending)} indexing`} />
      );
      break;
    case "failed":
      status = (
        <StatusChip icon={<CircleXIcon aria-hidden="true" className="size-3.5 shrink-0" />}>
          Indexing failed
        </StatusChip>
      );
      break;
    case "unfinished":
      status = (
        <StatusChip icon={<TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />}>
          Upload not finished
        </StatusChip>
      );
      break;
    case "replace-failed":
    case "ready":
      status = (
        <StatusChip
          icon={
            <CircleCheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-status-success" />
          }
        >
          {report ? `Ready · ${report.short}` : "Ready"}
        </StatusChip>
      );
      break;
    default:
      status = null;
  }

  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-background px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-link"
        >
          <SourceIcon kind={document.sourceKind} />
        </span>
        <h2
          className="min-w-0 flex-1 truncate type-ui font-semibold text-foreground"
          title={document.title}
        >
          {document.title}
        </h2>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <Badge variant="secondary">
          <SourceIcon kind={document.sourceKind} className="size-3" />
          {SOURCE_LABELS[document.sourceKind] ?? "Document"}
        </Badge>
        {version ? (
          <Badge variant={stale ? "warning" : "outline"}>
            {stale ? `${versionLabel(version)} · replaced` : versionLabel(version)}
          </Badge>
        ) : null}
        {external ? (
          <a
            href={external}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 type-meta text-link underline decoration-1 underline-offset-3 hover:decoration-2"
          >
            {document.sourceKind === "youtube" ? "Open on YouTube" : "Open the original page"}
            <ExternalLinkIcon aria-hidden="true" className="size-3" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ) : null}
        {status}
        {instructionPages.length > 0 ? (
          <button
            type="button"
            onClick={() => onOpenPage(Math.min(...instructionPages))}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md type-meta text-foreground-soft underline decoration-border-strong decoration-1 underline-offset-3 hover:text-foreground ${HIT_AREA_ROW}`}
          >
            <ShieldAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-status-warning" />
            {instructionWarning(instructionPages)}
            <span className="sr-only">. It was treated as content. Open the page.</span>
          </button>
        ) : null}
        {unread ? (
          <StatusChip
            icon={
              <TriangleAlertIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-status-warning"
              />
            }
          >
            {unread}
          </StatusChip>
        ) : null}
      </div>
    </div>
  );
}
