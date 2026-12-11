"use client";

import type { DocumentSummary, Folder, VersionSummary } from "@sourcelens/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileUpIcon,
  FolderIcon,
  HourglassIcon,
  type LucideIcon,
  RefreshCwIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId } from "react";

import { MonoMeta } from "@/components/common/mono-meta";
import { MoveToFolderSubmenu } from "@/components/folders/folder-menus";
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
import { SOURCE_LABELS, SourceIcon } from "@/components/shell/source-icon";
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
  /** "New folder" from the move menu: create a folder and file this document in it. */
  onNewFolder: (doc: DocumentSummary) => void;
}

/** Status as a chip: an icon and words, never colour alone (status colours are not approved yet). */
function StatusChip({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <Badge variant="secondary" className="h-6 gap-1.5 px-2.5 [&>svg]:size-3.5">
      <Icon aria-hidden="true" />
      {children}
    </Badge>
  );
}

function ReadyChip({ active }: { active: VersionSummary }) {
  const coverage = coverageSummary(active.coverage);
  return coverage?.warnings ? (
    <StatusChip icon={TriangleAlertIcon}>Ready with warnings</StatusChip>
  ) : (
    <StatusChip icon={CircleCheckIcon}>Ready</StatusChip>
  );
}

function Detail({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p id={id} className="type-ui-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** Why Retry is off while another upload runs: said in words, for touch and screen readers too. */
const BUSY_HINT = "Finish the current upload first.";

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
  const busyHintId = useId();
  return (
    <div className="flex flex-col items-start gap-1.5">
      <StatusChip icon={CircleAlertIcon}>{label}</StatusChip>
      <Detail>{reason.message}</Detail>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onRetry}
          disabled={busy}
          focusableWhenDisabled
          aria-describedby={busy ? busyHintId : undefined}
        >
          {reason.sameFileMayWork ? "Retry" : "Upload a different file"}
        </Button>
        <Button variant="link" size="sm" onClick={onRemove} disabled={removing}>
          {removing ? "Removing…" : removeLabel}
        </Button>
      </div>
      {busy && <Detail id={busyHintId}>{BUSY_HINT}</Detail>}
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
  onNewFolder,
}: {
  doc: DocumentSummary;
  openable: boolean;
  replaceable: boolean;
  busy: boolean;
  onReplace: () => void;
  onDelete: () => void;
  onNewFolder: () => void;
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
            <ExternalLinkIcon aria-hidden="true" />
            Open
          </DropdownMenuLinkItem>
        )}
        <MoveToFolderSubmenu
          documentId={doc.id}
          folderId={doc.folderId}
          onNewFolder={onNewFolder}
        />
        {replaceable && (
          <DropdownMenuItem disabled={busy} onClick={onReplace} className="items-start">
            {/* Two lines of text: the icon sits on the first, as in every other item. */}
            <FileUpIcon aria-hidden="true" className="mt-0.5" />
            <span className="flex flex-col">
              <span>Replace with a new version…</span>
              <span className="type-meta text-muted-foreground">
                {busy ? "One upload at a time" : "From a PDF, for now"}
              </span>
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <Trash2Icon aria-hidden="true" />
          Delete permanently…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One document in the library: its source icon, title (a link once it can be opened), version
 * and sample chips, pages, size, date and folder; the coverage line; status as a chip with words;
 * and the actions menu. Every state from IMPLEMENTATION.md 14.3 that a document can be in is
 * drawn here.
 */
export function DocumentRow({
  doc,
  folder,
  plan,
  now,
  upload,
  onReplace,
  onRetry,
  onDelete,
  onNewFolder,
}: DocumentRowActions & {
  doc: DocumentSummary;
  /** The folder it is filed in, when the list shows every folder. */
  folder: Folder | null;
  plan: PlanLimits;
  /** When the list was fetched; used to spot uploads nobody finished. */
  now: number;
  upload: LibraryUpload;
}) {
  const queryClient = useQueryClient();
  const phase = documentPhase(doc);
  const shown = shownVersion(doc);
  const openable = canOpen(doc);
  // Only PDFs take a new version from a file for now; other sources are imported again instead.
  const replaceable = canReplace(doc) && doc.sourceKind === "pdf";
  const titleId = `document-${doc.id}-title`;
  const busyHintId = `document-${doc.id}-busy`;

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
      status = <StatusChip icon={Trash2Icon}>Deleting</StatusChip>;
      break;
    case "unfinished":
      status = (
        <div className="flex flex-col items-start gap-1.5">
          <StatusChip icon={CircleAlertIcon}>Upload did not finish</StatusChip>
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
          <StatusChip icon={CircleAlertIcon}>Upload did not finish</StatusChip>
          <Detail>The upload stopped before the whole file arrived.</Detail>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onRetry(doc)}
              disabled={upload.busy}
              focusableWhenDisabled
              aria-describedby={upload.busy ? busyHintId : undefined}
            >
              Retry
            </Button>
            <Button variant="link" size="sm" onClick={() => onDelete(doc)}>
              Remove
            </Button>
          </div>
          {upload.busy && <Detail id={busyHintId}>{BUSY_HINT}</Detail>}
        </div>
      ) : (
        <StatusChip icon={UploadIcon}>Uploading</StatusChip>
      );
      break;
    case "queued": {
      const detail = isWaiting(phase.version.progress) ? stageDetail(phase.version.progress) : null;
      status = (
        <div className="flex flex-col items-start gap-1.5">
          <StatusChip icon={HourglassIcon}>Queued for indexing</StatusChip>
          {detail && <p className="type-meta text-muted-foreground">{detail}</p>}
        </div>
      );
      break;
    }
    case "indexing": {
      const detail = stageDetail(phase.version.progress);
      status = (
        <div className="flex flex-col items-start gap-1.5">
          <StatusChip icon={HourglassIcon}>Indexing</StatusChip>
          {detail && <p className="type-meta text-muted-foreground">{detail}</p>}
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
      status = <ReadyChip active={phase.active} />;
      break;
    case "replacing": {
      const next = versionLabel(phase.pending);
      const detail =
        phase.pending.status === "processing" || isWaiting(phase.pending.progress)
          ? stageDetail(phase.pending.progress)
          : null;
      status = (
        <div className="flex flex-col items-start gap-1.5">
          <ReadyChip active={phase.active} />
          <p className="flex items-start gap-1.5 type-ui-sm text-foreground-soft">
            <RefreshCwIcon aria-hidden="true" className="mt-px size-4 shrink-0" />
            <span>
              Updating to {next}: {pendingStatusText(phase.pending).toLowerCase()}
            </span>
          </p>
          {detail && <p className="type-meta text-muted-foreground">{detail}</p>}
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
              {removeVersion.isPending ? `Cancelling ${next}…` : `Cancel ${next}`}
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
          <ReadyChip active={phase.active} />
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
    <li
      aria-labelledby={titleId}
      className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] gap-x-3 gap-y-3 px-4 py-4 sm:px-5 md:grid-cols-[2.5rem_minmax(0,1fr)_minmax(12rem,17rem)_auto] md:gap-x-5"
    >
      <span
        aria-hidden="true"
        className="col-start-1 row-start-1 grid size-10 place-items-center rounded-lg border border-border bg-muted text-foreground-soft"
      >
        <SourceIcon kind={doc.sourceKind} className="size-5" />
      </span>

      <div className="col-start-2 row-start-1 min-w-0 self-center">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 id={titleId} className="min-w-0 type-ui font-medium text-foreground wrap-anywhere">
            {openable ? (
              <Link
                href={workspaceHref(doc.id)}
                className="rounded-sm py-1 text-foreground underline-offset-3 hover:text-link hover:underline pointer-coarse:py-3.5"
              >
                {doc.title}
              </Link>
            ) : (
              doc.title
            )}
          </h3>
          {shown && <Badge variant="outline">{versionLabel(shown)}</Badge>}
          {phase.kind === "replacing" && <Badge variant="outline">Updating</Badge>}
          {doc.isSample && <Badge>Sample</Badge>}
        </div>
        <MonoMeta
          className="mt-1"
          items={[
            SOURCE_LABELS[doc.sourceKind],
            shown?.pageCount != null && pluralize(shown.pageCount, "page"),
            shown && shown.byteSize > 0 && formatBytes(shown.byteSize),
            `Updated ${formatDate(doc.updatedAt)}`,
            folder && (
              <span
                className="inline-flex max-w-full min-w-0 items-center gap-1 align-bottom"
                key="folder"
              >
                <FolderIcon aria-hidden="true" className="size-3 shrink-0" />
                <span className="sr-only">In the folder </span>
                <span className="truncate">{folder.name}</span>
              </span>
            ),
          ]}
        />
        {coverage && (
          <p className="mt-1.5 max-w-measure type-ui-sm text-muted-foreground">{coverage.text}</p>
        )}
      </div>

      <div className="col-span-2 col-start-2 row-start-2 min-w-0 md:col-span-1 md:col-start-3 md:row-start-1 md:self-center">
        {status}
        <InlineError error={removeVersion.error} className="mt-2" />
      </div>

      <div className="col-start-3 row-start-1 self-start md:col-start-4 md:self-center">
        {phase.kind !== "deleting" && (
          <RowMenu
            doc={doc}
            openable={openable}
            replaceable={replaceable}
            busy={upload.busy}
            onReplace={() => onReplace(doc)}
            onDelete={() => onDelete(doc)}
            onNewFolder={() => onNewFolder(doc)}
          />
        )}
      </div>

      {/* This row's own upload (progress, a question, the result): a line of its own under the
          title and status columns, where a long file name has room. */}
      <UploadStatus
        upload={upload}
        origin={{ kind: "row", documentId: doc.id }}
        className="col-span-2 col-start-2 min-w-0 border-t border-border pt-3 empty:hidden"
      />
    </li>
  );
}
