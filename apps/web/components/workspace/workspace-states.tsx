"use client";

import NumberFlow from "@number-flow/react";
import type { DocumentDetail, DocumentSummary, VersionSummary } from "@sourcelens/shared";
import { PLAN_LIMITS } from "@sourcelens/shared";
import { cn } from "cn";
import {
  CheckIcon,
  CircleDotIcon,
  CircleIcon,
  ClockIcon,
  FileTextIcon,
  LogInIcon,
  TriangleAlertIcon,
  WifiOffIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/common/empty-state";
import { MonoMeta } from "@/components/common/mono-meta";
import { StatusLine } from "@/components/common/status-line";
import { SourceIcon } from "@/components/shell/source-icon";
import { Button } from "@/components/ui/button";
import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { useDocumentVisible } from "@/components/workspace/browser-state";
import {
  failureMessage,
  isStaleUpload,
  stageSteps,
  versionLabel,
  waitText,
} from "@/components/workspace/document-status";
import { signInHref } from "@/lib/auth/paths";
import { useViewer } from "@/lib/auth/viewer-context";
import { formatBytes, formatDateTime, pluralize } from "@/lib/format";

/** A state in the reader column, at reading width, scrolling on its own. */
export function StateFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("h-full overflow-y-auto", className)}>
      <div className="flex max-w-measure flex-col gap-6 px-6 py-10 md:px-10 md:py-14">
        {children}
      </div>
    </div>
  );
}

/**
 * A 401 from any workspace request (DESIGN.md "session expired"). Sign-in comes back to the same
 * document, conversation and scope.
 */
export function SessionExpired({ className }: { className?: string }) {
  const viewer = useViewer();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const next = query ? `${pathname}?${query}` : pathname;
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-start gap-2 rounded-2xl border border-status-border bg-status-error-soft p-4",
        className,
      )}
    >
      <p className="flex items-center gap-2 type-ui font-medium text-foreground">
        <LogInIcon aria-hidden="true" className="size-4 shrink-0 text-danger" />
        Your session has ended
      </p>
      <p className="max-w-measure type-ui text-muted-foreground">
        {viewer.isGuest
          ? "Guest sessions cannot be reopened once they end. Sign in to start again."
          : "Sign in again to continue where you were. Your documents are safe."}
      </p>
      <Button
        variant="outline"
        className="mt-2"
        nativeButton={false}
        render={<Link href={signInHref(next)} />}
      >
        Sign in
      </Button>
    </div>
  );
}

/** Shown while the browser reports no connection. */
export function OfflineBar() {
  return (
    <div role="status" className="border-b border-border bg-background px-4 py-2">
      <StatusLine tone="caution" icon={WifiOffIcon}>
        You are offline. The open document stays readable; asking and loading other documents need a
        connection and will work again when you reconnect.
      </StatusLine>
    </div>
  );
}

/** First visit: nothing to read yet. */
export function NoDocuments() {
  return (
    <div className="flex flex-1 items-start overflow-y-auto px-gutter">
      <EmptyState
        className="py-16"
        label="No documents yet"
        action={
          <Button nativeButton={false} render={<Link href="/library" />}>
            Go to your library
          </Button>
        }
      >
        Add a file, a web page or a video in your library, then read it here and ask questions about
        it. Every sentence of an answer points to the lines it came from.
      </EmptyState>
    </div>
  );
}

/** How many documents the "no document open" state offers to open. */
const PICK_LIMIT = 6;

/**
 * Documents exist, but none is open: the most recent ready ones to open with one click, and the
 * library for the rest. With Writer or Research open, says that they work without one.
 */
export function NoDocumentOpen({
  notice,
  documents,
  onOpen,
  toolHint,
}: {
  notice?: ReactNode;
  documents?: readonly DocumentSummary[];
  onOpen?: (id: string) => void;
  /** "Writer" or "Research" when that tool is open: it works across every document. */
  toolHint?: string | null;
}) {
  const recent = (documents ?? [])
    .filter((doc) => doc.status === "active" && doc.activeVersion !== null)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, PICK_LIMIT);
  return (
    <StateFrame>
      {notice}
      <div className="flex flex-col items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 items-center justify-center rounded-full bg-primary-soft text-link"
        >
          <FileTextIcon className="size-5" />
        </span>
        <h2 className="type-title text-foreground">No document open</h2>
        <p className="max-w-measure type-ui text-foreground-soft">
          {toolHint
            ? `${toolHint} works across all your documents without one open. Open a document to read along and check each citation on its page.`
            : "Open a document to read it here and to ask about it. Chat can also search all your documents at once."}
        </p>
      </div>
      {recent.length > 0 && onOpen ? (
        <ul aria-label="Recent documents" className="flex flex-col gap-2">
          {recent.map((doc) => (
            <li key={doc.id}>
              <button
                type="button"
                onClick={() => onOpen(doc.id)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border bg-background px-3 py-2.5 text-left hover:border-border-strong hover:bg-hover"
              >
                <SourceIcon
                  kind={doc.sourceKind}
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate type-ui text-foreground">{doc.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <Button variant="outline" nativeButton={false} render={<Link href="/library" />}>
          Go to your library
        </Button>
      </div>
    </StateFrame>
  );
}

/** The `doc` in the URL is not one of the caller's documents (API 404, or not an id at all). */
export function DocumentNotFound({ onClose }: { onClose: () => void }) {
  return (
    <StateFrame>
      <div
        role="alert"
        className="flex flex-col items-start gap-2 rounded-2xl border border-status-border bg-status-warning-soft p-4"
      >
        <p className="flex items-center gap-2 type-ui font-medium text-foreground">
          <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-caution" />
          Document not found
        </p>
        <p className="type-ui text-muted-foreground">
          This document does not exist in your workspace, or it was deleted.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" onClick={onClose}>
            Close it
          </Button>
          <Button variant="link" nativeButton={false} render={<Link href="/library" />}>
            Go to your library
          </Button>
        </div>
      </div>
    </StateFrame>
  );
}

/** First upload still on its way or being indexed: the stages, with real page counts. */
export function IndexingState({
  document,
  version,
}: {
  document: DocumentDetail;
  version: VersionSummary;
}) {
  const visible = useDocumentVisible();
  const steps = stageSteps(version);
  const stale = isStaleUpload(version, Date.now());
  const waiting = waitText(version.progress);

  return (
    <StateFrame>
      <header className="flex flex-col gap-2">
        <p className="type-label text-muted-foreground">
          {version.status === "uploading" ? "Uploading" : "Indexing"}
        </p>
        <h2 className="type-title text-foreground">{document.title}</h2>
        <MonoMeta
          items={[
            versionLabel(version),
            version.pageCount ? pluralize(version.pageCount, "page") : null,
            formatBytes(version.byteSize),
            `added ${formatDateTime(version.createdAt)}`,
          ]}
        />
      </header>

      {version.status === "uploading" ? (
        <StatusLine tone={stale ? "caution" : "neutral"} as="div">
          {stale
            ? "This upload did not finish. If the tab that was uploading it closed, upload the file again from your library."
            : "The file is still uploading from the tab that added it. Indexing starts when it arrives."}
        </StatusLine>
      ) : (
        <div aria-live="polite" className="rounded-2xl border border-border bg-background p-4">
          <Trace>
            {steps.map((step) => {
              const status = step.status === "done" ? undefined : step.status;
              return (
                <TraceLine
                  key={step.stage}
                  // The one loop stops while the tab is hidden, and while indexing waits.
                  status={status === "running" && (!visible || waiting) ? undefined : status}
                  aria-current={step.status === "running" ? "step" : undefined}
                >
                  <TraceIcon>
                    {step.status === "done" ? (
                      <CheckIcon className="text-verified" />
                    ) : step.status === "running" ? (
                      <CircleDotIcon className="text-primary" />
                    ) : (
                      <CircleIcon />
                    )}
                  </TraceIcon>
                  <TraceTitle>
                    {step.label}
                    <span className="sr-only">
                      {step.status === "done"
                        ? ", done"
                        : step.status === "running"
                          ? ", in progress"
                          : ", to come"}
                    </span>
                  </TraceTitle>
                  {step.pages && (
                    <TraceDescription>
                      <NumberFlow value={step.pages.done} locales="en-GB" /> of{" "}
                      {pluralize(step.pages.total, "page")}
                    </TraceDescription>
                  )}
                </TraceLine>
              );
            })}
          </Trace>
        </div>
      )}

      {waiting && (
        <StatusLine tone="neutral" icon={ClockIcon} as="div">
          {waiting}
        </StatusLine>
      )}

      <p className="max-w-measure type-ui text-muted-foreground">
        {version.status === "queued" && !waiting && "Waiting for the indexer to pick it up. "}
        You can read and ask about this document once it is indexed. This page updates by itself.
      </p>
    </StateFrame>
  );
}

/** First upload failed: nothing answers yet. Retry and replace live in the library. */
export function FailedState({
  document,
  version,
}: {
  document: DocumentDetail;
  version: VersionSummary;
}) {
  const viewer = useViewer();
  const plan = viewer.isGuest ? PLAN_LIMITS.guest : PLAN_LIMITS.user;
  return (
    <StateFrame>
      <header className="flex flex-col gap-2">
        <p className="type-label text-muted-foreground">Indexing failed</p>
        <h2 className="type-title text-foreground">{document.title}</h2>
        <MonoMeta items={[versionLabel(version), formatBytes(version.byteSize)]} />
      </header>
      <div
        role="alert"
        className="flex flex-col items-start gap-2 rounded-2xl border border-status-border bg-status-error-soft p-4"
      >
        <p className="type-ui text-foreground">
          {failureMessage(version.errorCode, plan, version.pageCount)}
        </p>
        <p className="type-ui text-muted-foreground">
          Nothing from this file can be searched or cited. Try again, or upload a different file,
          from your library.
        </p>
        <Button
          variant="outline"
          className="mt-2"
          nativeButton={false}
          render={<Link href="/library" />}
        >
          Go to your library
        </Button>
      </div>
    </StateFrame>
  );
}

/** A document whose first upload never completed. */
export function UnfinishedState({ document }: { document: DocumentDetail }) {
  return (
    <StateFrame>
      <header className="flex flex-col gap-2">
        <p className="type-label text-muted-foreground">Upload not finished</p>
        <h2 className="type-title text-foreground">{document.title}</h2>
      </header>
      <StatusLine tone="caution" as="div">
        The upload of this document did not finish, so there is nothing to read yet. Upload the file
        again from your library.
      </StatusLine>
      <div>
        <Button variant="outline" nativeButton={false} render={<Link href="/library" />}>
          Go to your library
        </Button>
      </div>
    </StateFrame>
  );
}
