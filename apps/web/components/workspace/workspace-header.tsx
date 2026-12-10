"use client";

import type { VersionSummary } from "@sourcelens/shared";
import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  type CoverageReport,
  pagesShort,
  versionLabel,
} from "@/components/workspace/document-status";

/**
 * The workspace's line in the 48 px app header (DESIGN.md section 4): the document's title, its
 * version chip, the coverage line, then the scope switch and the brief toggle. One line; the
 * title truncates first, then the coverage line hides on narrower screens.
 */
export function WorkspaceHeader({
  title,
  version,
  stale,
  coverage,
  actions,
}: {
  title: string | null;
  version: VersionSummary | null;
  /** The reader shows a version that has since been replaced. */
  stale: boolean;
  coverage: CoverageReport | null;
  actions?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      {title ? (
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 truncate type-ui font-medium text-foreground" title={title}>
            {title}
          </p>
          {version &&
            (stale ? (
              <span className="shrink-0 border border-rule-strong px-1 type-meta text-caution">
                {versionLabel(version)} · replaced
              </span>
            ) : (
              <span className="shrink-0 border border-rule-strong px-1 type-meta text-foreground">
                {versionLabel(version)}
              </span>
            ))}
          {coverage ? (
            <span
              className={`hidden shrink-0 items-center gap-1 type-meta lg:flex ${coverage.warnings ? "text-caution" : "text-muted-foreground"}`}
            >
              {coverage.warnings ? (
                <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
              ) : (
                <CircleCheckIcon aria-hidden="true" className="size-3.5 text-verified" />
              )}
              {coverage.short}
            </span>
          ) : (
            pagesShort(version) && (
              <span className="hidden shrink-0 type-meta text-muted-foreground lg:inline">
                {pagesShort(version)}
              </span>
            )
          )}
        </div>
      ) : (
        <p className="min-w-0 truncate type-ui text-muted-foreground">No document open</p>
      )}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
