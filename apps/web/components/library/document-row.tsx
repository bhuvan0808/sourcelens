"use client";

import type { DocumentSummary, VersionSummary } from "@sourcelens/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EllipsisIcon, HourglassIcon, RefreshCwIcon, Trash2Icon, UploadIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { MonoMeta } from "@/components/common/mono-meta";
import { StatusLine } from "@/components/common/status-line";
import {
  canOpen,
  canReplace,
  coverageSummary,
  documentPhase,
  failureReason,
  isStaleUpload,
  isWaiting,
  type PlanLimits,
  pendingStatusText,
  shownVersion,
  stageDetail,
  versionLabel,
} from "@/components/library/document-state";
import { InlineError } from "@/components/library/inline-error";
import { UploadStatus } from "@/components/library/upload-status";
import type { LibraryUpload } from "@/components/library/use-library-upload";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cancelVersion } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import { formatBytes, formatDate, pluralize } from "@/lib/format";

export function workspaceHref(documentId: string): string {
  return `/workspace?doc=${encodeURIComponent(documentId)}`;
}

export interface DocumentRowActions {
  /** Choose a file to upload as a new version of this document. */
  onReplace: (doc: DocumentSummary) => void;
  /** After a failed version: the same file again if this page still has it, else choose one. */
  onRetry: (doc: DocumentSummary) => void;
  /** Open the delete confirmation. */
  onDelete: (doc: DocumentSummary) => void;
}

/** Shared by the entries and the column labels above them. */
export const ROW_GRID =
  "grid grid-cols-[1.75rem_minmax(0,1fr)_auto] gap-x-3 md:grid-cols-[2.5rem_minmax(0,1fr)_minmax(13rem,19rem)_auto] md:gap-x-6";

function ReadyLine({ active }: { active: VersionSummary }) {
  const coverage = coverageSummary(active.coverage);
  return coverage?.warnings ? (
    <StatusLine tone="caution">Ready with warnings</StatusLine>
  ) : (
    <StatusLine tone="verified">Ready</StatusLine>
  );
}

function Detail({ children }: { children: ReactNode }) {
  return <p className="type-ui-sm text-muted-foreground">{children}</p>;
}

/** A failed version: the reason in plain words, then Retry (or a different file) and Remove. */
function Failure({
  version,
  label,
  plan,
  busy,
  onRetry,
  removeLabel,
  onRemove,
  removing,
}: {
  version: VersionSummary;
  label: string;
  plan: PlanLimits;
  busy: boolean;
  onRetry: () => void;
  removeLabel: string;
  onRemove: () => void;
  removing?: boolean;
}) {
  const reason = failureReason(version.errorCode, plan, version.pageCount);
  return (
    <div className="flex flex-col items-start gap-1.5">
      <StatusLine tone="danger">{label}</StatusLine>
      <Detail>{reason.message}</Detail>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onRetry}
          disabled={busy}
          focusableWhenDisabled
          title={busy ? "Finish the current upload first" : undefined}
        >
          {reason.sameFileMayWork ? "Retry" : "Upload a different file"}
        </Button>
        <Button variant="link" size="sm" onClick={onRemove} disabled={removing}>
          {removing ? "Removing" : removeLabel}
        </Button>
      </div>
    </div>
  );
}

function RowMenu({
  doc,
  openable,
  replaceable,
  busy,
  onReplace,
  onDelete,
}: {
  doc: DocumentSummary;
  openable: boolean;
  replaceable: boolean;
  busy: boolean;
  onReplace: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${doc.title}`} />}
      >
        <EllipsisIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {openable && (
          <DropdownMenuLinkItem render={<Link href={workspaceHref(doc.id)} />}>
            Open in workspace
          </DropdownMenuLinkItem>
        )}
        {replaceable && (
          <DropdownMenuItem disabled={busy} onClick={onReplace}>
            <span className="flex flex-col">
              <span>Replace with a new version</span>
              {busy && (
                <span className="type-meta text-muted-foreground">One upload at a time</span>
              )}
            </span>
          </DropdownMenuItem>
        )}
        {(openable || replaceable) && <DropdownMenuSeparator />}
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          Delete permanently
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One entry of the library's contents: number, title (a link once it can be opened), version
 * chip, pages, size and date; the coverage line; status in words with an icon; and actions.
 * Every state from IMPLEMENTATION.md 14.3 that a document can be in is drawn here.
 */
export function DocumentRow({
  doc,
  position,
  plan,
  now,
  upload,
  onReplace,
  onRetry,
  onDelete,
}: DocumentRowActions & {
  doc: DocumentSummary;
  /** 1-based place in the list. */
  position: number;
  plan: PlanLimits;
  /** When the list was fetched; used to spot uploads nobody finished. */
  now: number;
  upload: LibraryUpload;
}) {
  const queryClient = useQueryClient();
  const phase = documentPhase(doc);
  const shown = shownVersion(doc);
  const openable = canOpen(doc);
  const replaceable = canReplace(doc);
  const titleId = `document-${doc.id}-title`;

  const removeVersion = useMutation({
    mutationFn: (version: VersionSummary) => cancelVersion(doc.id, version.id),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.documents }),
        queryClient.invalidateQueries({ queryKey: queryKeys.usage }),
      ]),
  });

  // This page's own upload of a new version: its progress and Cancel are shown below instead.
  const ownUpload =
    upload.state.step === "uploading" &&
    upload.state.target.kind === "version" &&
    upload.state.target.documentId === doc.id;

  const active =
    phase.kind === "ready" || phase.kind === "replacing" || phase.kind === "replace-failed"
      ? phase.active
      : null;
  const coverage = active ? coverageSummary(active.coverage) : null;

  let status: ReactNode;
  switch (phase.kind) {
    case "deleting":
      status = (
        <StatusLine tone="neutral" icon={Trash2Icon}>
          Deleting
        </StatusLine>
      );
      break;
    case "unfinished":
      status = (
        <div className="flex flex-col items-start gap-1.5">
          <StatusLine tone="danger">Upload did not finish</StatusLine>
          <Detail>No file arrived for this document.</Detail>
          <Button variant="link" size="sm" className="mt-1" onClick={() => onDelete(doc)}>
            Remove
          </Button>
        </div>
      );
      break;
    case "uploading":
      status = isStaleUpload(phase.version, now) ? (
        <div className="flex flex-col items-start gap-1.5">
          <StatusLine tone="danger">Upload did not finish</StatusLine>
          <Detail>The upload stopped before the whole file arrived.</Detail>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onRetry(doc)}
              disabled={upload.busy}
              focusableWhenDisabled
            >
              Retry
            </Button>
            <Button variant="link" size="sm" onClick={() => onDelete(doc)}>
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <StatusLine tone="neutral" icon={UploadIcon}>
          Uploading
        </StatusLine>
      );
      break;
    case "queued": {
      const detail = isWaiting(phase.version.progress) ? stageDetail(phase.version.progress) : null;
      status = (
        <div className="flex flex-col gap-1">
          <StatusLine tone="neutral" icon={HourglassIcon}>
            Queued for indexing
          </StatusLine>
          {detail && <p className="pl-5.5 type-meta text-muted-foreground">{detail}</p>}
        </div>
      );
      break;
    }
    case "indexing": {
      const detail = stageDetail(phase.version.progress);
      status = (
        <div className="flex flex-col gap-1">
          <StatusLine tone="neutral" icon={HourglassIcon}>
            Indexing
          </StatusLine>
          {detail && <p className="pl-5.5 type-meta text-muted-foreground">{detail}</p>}
        </div>
      );
      break;
    }
    case "failed":
      status = (
        <Failure
          version={phase.version}
          label="Failed"
          plan={plan}
          busy={upload.busy}
          onRetry={() => onRetry(doc)}
          removeLabel="Remove"
          onRemove={() => onDelete(doc)}
        />
      );
      break;
    case "ready":
      status = <ReadyLine active={phase.active} />;
      break;
    case "replacing": {
      const next = versionLabel(phase.pending);
      const detail =
        phase.pending.status === "processing" || isWaiting(phase.pending.progress)
          ? stageDetail(phase.pending.progress)
          : null;
      status = (
        <div className="flex flex-col items-start gap-1.5">
          <ReadyLine active={phase.active} />
          <StatusLine tone="neutral" icon={RefreshCwIcon}>
            Updating to {next}: {pendingStatusText(phase.pending).toLowerCase()}
          </StatusLine>
          {detail && <p className="pl-5.5 type-meta text-muted-foreground">{detail}</p>}
          <Detail>
            {versionLabel(phase.active)} keeps answering until {next} is ready.
          </Detail>
          {!ownUpload && (
            <Button
              variant="link"
              size="sm"
              className="mt-1"
              onClick={() => removeVersion.mutate(phase.pending)}
              disabled={removeVersion.isPending}
            >
              {removeVersion.isPending ? `Cancelling ${next}` : `Cancel ${next}`}
            </Button>
          )}
        </div>
      );
      break;
    }
    case "replace-failed": {
      const failed = versionLabel(phase.pending);
      status = (
        <div className="flex flex-col items-start gap-2">
          <ReadyLine active={phase.active} />
          <Failure
            version={phase.pending}
            label={`${failed} failed; ${versionLabel(phase.active)} still answers`}
            plan={plan}
            busy={upload.busy}
            onRetry={() => onRetry(doc)}
            removeLabel={`Remove ${failed}`}
            onRemove={() => removeVersion.mutate(phase.pending)}
            removing={removeVersion.isPending}
          />
        </div>
      );
      break;
    }
  }

  return (
    <li aria-labelledby={titleId} className={`${ROW_GRID} gap-y-3 border-b border-rule py-5`}>
      <span
        aria-hidden="true"
        className="col-start-1 row-start-1 pt-0.5 type-meta text-muted-foreground"
      >
        {String(position).padStart(2, "0")}
      </span>

      <div className="col-start-2 row-start-1 min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <h3 id={titleId} className="min-w-0 type-ui font-medium text-foreground wrap-anywhere">
            {openable ? (
              <Link
                href={workspaceHref(doc.id)}
                className="text-primary underline decoration-1 underline-offset-3 hover:decoration-2"
              >
                {doc.title}
              </Link>
            ) : (
              doc.title
            )}
          </h3>
          {shown && <Badge>{versionLabel(shown)}</Badge>}
          {phase.kind === "replacing" && <Badge variant="outline">Updating</Badge>}
          {doc.isSample && <Badge variant="secondary">Sample</Badge>}
        </div>
        <MonoMeta
          className="mt-1.5"
          items={[
            shown?.pageCount != null && pluralize(shown.pageCount, "page"),
            shown && shown.byteSize > 0 && formatBytes(shown.byteSize),
            `Updated ${formatDate(doc.updatedAt)}`,
          ]}
        />
        {coverage && (
          <p className="mt-1.5 max-w-measure type-ui-sm text-muted-foreground">{coverage.text}</p>
        )}
      </div>

      <div className="col-span-2 col-start-2 row-start-2 min-w-0 md:col-span-1 md:col-start-3 md:row-start-1">
        {status}
        <InlineError error={removeVersion.error} className="mt-2" />
        <UploadStatus
          upload={upload}
          origin={{ kind: "row", documentId: doc.id }}
          className="mt-3 border-t border-rule pt-3"
        />
      </div>

      <div className="col-start-3 row-start-1 -mt-1.5 md:col-start-4">
        {phase.kind !== "deleting" && (
          <RowMenu
            doc={doc}
            openable={openable}
            replaceable={replaceable}
            busy={upload.busy}
            onReplace={() => onReplace(doc)}
            onDelete={() => onDelete(doc)}
          />
        )}
      </div>
    </li>
  );
}
