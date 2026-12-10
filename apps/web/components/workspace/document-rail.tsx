"use client";

import type { DocumentSummary } from "@sourcelens/shared";
import { cn } from "cn";
import {
  ClockIcon,
  FileTextIcon,
  FileWarningIcon,
  FileXIcon,
  type LucideIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { MonoMeta } from "@/components/common/mono-meta";
import { StatusLine, type StatusTone } from "@/components/common/status-line";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  documentPhase,
  isStaleUpload,
  pagesShort,
  stageDetail,
  unreadPagesText,
  versionLabel,
} from "@/components/workspace/document-status";

interface RowStatus {
  tone: StatusTone;
  icon: LucideIcon;
  text: string;
}

/** Status in words plus an icon (DESIGN.md "Document row"); null when it simply answers. */
function rowStatus(doc: DocumentSummary, now: number): RowStatus | null {
  const phase = documentPhase(doc);
  switch (phase.kind) {
    case "deleting":
      return { tone: "neutral", icon: Trash2Icon, text: "Being deleted" };
    case "unfinished":
      return { tone: "caution", icon: FileWarningIcon, text: "Upload not finished" };
    case "indexing":
      return isStaleUpload(phase.version, now)
        ? { tone: "caution", icon: FileWarningIcon, text: "Upload not finished" }
        : { tone: "neutral", icon: ClockIcon, text: stageDetail(phase.version) };
    case "failed":
      return { tone: "danger", icon: FileXIcon, text: "Indexing failed" };
    case "replacing":
      return {
        tone: "neutral",
        icon: ClockIcon,
        text: `${versionLabel(phase.pending)}: ${stageDetail(phase.pending).toLowerCase()}`,
      };
    case "replace-failed":
      return {
        tone: "caution",
        icon: FileWarningIcon,
        text: `${versionLabel(phase.pending)} failed; ${versionLabel(phase.active)} answers`,
      };
    case "ready": {
      const unread = unreadPagesText(phase.active.coverage);
      return unread ? { tone: "caution", icon: FileWarningIcon, text: unread } : null;
    }
  }
}

function rowIcon(doc: DocumentSummary): LucideIcon {
  const phase = documentPhase(doc);
  if (phase.kind === "deleting") return Trash2Icon;
  if (phase.kind === "failed") return FileXIcon;
  if (phase.kind === "indexing" || phase.kind === "replacing") return ClockIcon;
  if (phase.kind === "unfinished" || phase.kind === "replace-failed") return FileWarningIcon;
  return FileTextIcon;
}

/** The documents, newest first as the API lists them. Choosing one opens it in the reader. */
export function DocumentList({
  documents,
  selectedId,
  onSelect,
}: {
  documents: readonly DocumentSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const now = Date.now();
  return (
    <ul className="flex flex-col">
      {documents.map((doc) => {
        const selected = doc.id === selectedId;
        const status = rowStatus(doc, now);
        const version = doc.activeVersion ?? doc.pendingVersion;
        const deleting = doc.status === "deleting";
        return (
          <li key={doc.id}>
            <button
              type="button"
              onClick={() => onSelect(doc.id)}
              disabled={deleting}
              aria-current={selected ? "true" : undefined}
              data-selected={selected ? "" : undefined}
              className="flex w-full cursor-pointer flex-col items-start gap-1 border-l-2 border-transparent py-2.5 pr-4 pl-3.5 text-left hover:bg-muted focus-ring-inset disabled:cursor-default disabled:opacity-60 data-selected:border-indigo data-selected:bg-accent pointer-coarse:py-3"
            >
              <span
                className="w-full truncate type-ui font-medium text-foreground"
                title={doc.title}
              >
                {doc.title}
              </span>
              <MonoMeta
                as="span"
                items={[
                  version ? versionLabel(version) : null,
                  pagesShort(doc.activeVersion),
                  doc.isSample ? "sample" : null,
                ]}
              />
              {status && (
                <StatusLine as="span" tone={status.tone} icon={status.icon} className="w-full">
                  <span className="line-clamp-2">{status.text}</span>
                </StatusLine>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The left rail (DESIGN.md section 4): documents, then the conversations. 248 px, or 56 px of
 * icons when collapsed. The conversation list is passed in by the workspace.
 */
export function DocumentRail({
  documents,
  error,
  onRetry,
  selectedId,
  onSelect,
  collapsed,
  onCollapsedChange,
  conversations,
}: {
  documents: readonly DocumentSummary[] | undefined;
  error: unknown;
  onRetry: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  conversations: ReactNode;
}) {
  if (collapsed) {
    return (
      <nav
        aria-label="Documents"
        className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-rule bg-background py-2"
      >
        <RailIconButton label="Show the document list" onClick={() => onCollapsedChange(false)}>
          <PanelLeftOpenIcon aria-hidden="true" />
        </RailIconButton>
        <div className="my-1 h-px w-8 bg-border" />
        <ul className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
          {(documents ?? []).map((doc) => {
            const Icon = rowIcon(doc);
            const status = rowStatus(doc, Date.now());
            const selected = doc.id === selectedId;
            const name = status ? `${doc.title}, ${status.text}` : doc.title;
            return (
              <li key={doc.id}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={name}
                        aria-current={selected ? "true" : undefined}
                        disabled={doc.status === "deleting"}
                        onClick={() => onSelect(doc.id)}
                        className={cn(selected && "border-l-2 border-l-indigo bg-accent")}
                      />
                    }
                  >
                    <Icon aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent side="right">{name}</TooltipContent>
                </Tooltip>
              </li>
            );
          })}
        </ul>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label="Add a PDF in your library"
                nativeButton={false}
                render={<Link href="/library" />}
              />
            }
          >
            <PlusIcon aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent side="right">Add a PDF in your library</TooltipContent>
        </Tooltip>
      </nav>
    );
  }

  return (
    <div className="flex w-62 shrink-0 flex-col border-r border-rule bg-background">
      <nav
        aria-labelledby="workspace-documents-heading"
        className="flex max-h-[55%] min-h-0 flex-col"
      >
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-rule pr-2 pl-4">
          <h2 id="workspace-documents-heading" className="type-label text-muted-foreground">
            Documents
          </h2>
          <RailIconButton
            label="Collapse the document list"
            onClick={() => onCollapsedChange(true)}
          >
            <PanelLeftCloseIcon aria-hidden="true" />
          </RailIconButton>
        </div>
        <div className="min-h-0 overflow-y-auto">
          <DocumentListBody
            documents={documents}
            error={error}
            onRetry={onRetry}
            selectedId={selectedId}
            onSelect={onSelect}
          />
        </div>
      </nav>
      <div className="flex min-h-0 flex-1 flex-col border-t border-rule">{conversations}</div>
    </div>
  );
}

/** The list, or its loading and error states, plus the way to add a document. */
export function DocumentListBody({
  documents,
  error,
  onRetry,
  selectedId,
  onSelect,
}: {
  documents: readonly DocumentSummary[] | undefined;
  error: unknown;
  onRetry: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (!documents) {
    return error ? (
      <ErrorState error={error} onRetry={onRetry} className="m-4" />
    ) : (
      <LoadingRows rows={3} label="Loading your documents" className="px-4" />
    );
  }
  return (
    <>
      <DocumentList documents={documents} selectedId={selectedId} onSelect={onSelect} />
      <div className="px-4 py-3">
        <Button variant="link" nativeButton={false} render={<Link href="/library" />}>
          <PlusIcon aria-hidden="true" />
          Add a PDF
        </Button>
      </div>
    </>
  );
}

function RailIconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} />}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}
