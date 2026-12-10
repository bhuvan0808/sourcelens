"use client";

import { type DocumentDetail, PLAN_LIMITS } from "@sourcelens/shared";
import { useQuery } from "@tanstack/react-query";
import { ClockIcon, HistoryIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { ErrorState } from "@/components/common/error-state";
import { StatusLine } from "@/components/common/status-line";
import { Button } from "@/components/ui/button";
import {
  coverageReport,
  documentPhase,
  failureMessage,
  stageDetail,
  versionLabel,
} from "@/components/workspace/document-status";
import { FlagLine } from "@/components/workspace/flag-line";
import type { JumpRequest } from "@/components/workspace/reader/page-highlights";
import { resetPdfWorker } from "@/components/workspace/reader/pdfjs";
import { ReaderBar, ReaderSkeleton } from "@/components/workspace/reader/reader-bar";
import { SessionExpired, StateFrame } from "@/components/workspace/workspace-states";
import { isApiError } from "@/lib/api/client";
import { downloadDocumentFile } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import { useViewer } from "@/lib/auth/viewer-context";

const PdfViewer = dynamic(() => import("@/components/workspace/reader/pdf-viewer"), {
  ssr: false,
  loading: () => <ReaderSkeleton label="Opening the reader" />,
});

/**
 * The reader for a document whose active version answers questions. It downloads the active
 * version's PDF once (DECISIONS 9.1: a 300-second signed URL, fetched by `downloadDocumentFile`
 * and never logged) and keeps the bytes, so reading never stops when the URL expires. A failed
 * download or a file pdf.js cannot open fetches a fresh URL on "Try again".
 */
export function ReaderPane({
  document,
  request,
  toolbarStart,
  onShownVersion,
  onOpenPage,
}: {
  document: DocumentDetail;
  /** The workspace's pinned jump, for any document. */
  request: JumpRequest | null;
  toolbarStart?: ReactNode;
  /** Told which version's bytes are on screen (null until they arrive), for the version chip. */
  onShownVersion?: (documentId: string, versionId: string | null) => void;
  /** Opens a page of the version on screen without a highlight ("See p. 9"). */
  onOpenPage: (versionId: string, page: number) => void;
}) {
  const viewer = useViewer();
  const active = document.activeVersion;
  const fileQuery = useQuery({
    queryKey: queryKeys.documentFile(document.id),
    queryFn: ({ signal }) => downloadDocumentFile(document.id, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
    enabled: active !== null,
  });
  const { data: file, refetch, isFetching } = fileQuery;
  // pdf.js could not open the bytes, or its worker never answered (pdf-viewer.tsx).
  const [viewerFailed, setViewerFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const shownVersionId = file?.versionId ?? null;
  useEffect(() => {
    onShownVersion?.(document.id, shownVersionId);
  }, [document.id, shownVersionId, onShownVersion]);

  const shown = file ? document.versions.find((version) => version.id === file.versionId) : null;
  const mine = request && request.target.documentId === document.id ? request : null;
  const mismatch = mine !== null && file !== undefined && mine.target.versionId !== file.versionId;
  // A citation in the version that has just replaced the one on screen: load it, then jump.
  const wantsNewer = mismatch && active !== null && mine.target.versionId === active.id;
  const earlier = mismatch && !wantsNewer;
  const viewerRequest = mine && file && mine.target.versionId === file.versionId ? mine : null;

  const fetchedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!wantsNewer || !mine || fetchedFor.current === mine.nonce) return;
    fetchedFor.current = mine.nonce;
    void refetch();
  }, [wantsNewer, mine, refetch]);

  const retry = useCallback(() => {
    resetPdfWorker();
    setViewerFailed(false);
    setAttempt((value) => value + 1);
    void refetch();
  }, [refetch]);

  // The error itself may carry details from inside the file; it is neither shown nor logged.
  const onLoadError = useCallback(() => setViewerFailed(true), []);

  if (!active) return null;

  if (!file) {
    if (fileQuery.isError) {
      return (
        <div className="flex h-full min-h-0 flex-col">
          <ReaderBar start={toolbarStart} />
          <StateFrame>
            {isApiError(fileQuery.error) && fileQuery.error.code === "unauthorized" ? (
              <SessionExpired />
            ) : (
              <ErrorState error={fileQuery.error} onRetry={() => void refetch()} />
            )}
          </StateFrame>
        </div>
      );
    }
    return <ReaderSkeleton label="Downloading the PDF" start={toolbarStart} />;
  }

  if (viewerFailed) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ReaderBar start={toolbarStart} />
        <StateFrame>
          <div
            role="alert"
            className="flex flex-col items-start gap-2 rounded-2xl border border-border bg-card p-4"
          >
            <p className="type-ui font-medium text-foreground">The PDF could not be shown</p>
            <p className="max-w-measure type-ui text-foreground-soft">
              Your browser could not open this file. Answers and their quoted sources still work.
              Try again to download a fresh copy.
            </p>
            <Button variant="outline" className="mt-2" onClick={retry} disabled={isFetching}>
              Try again
            </Button>
          </div>
        </StateFrame>
      </div>
    );
  }

  const plan = viewer.isGuest ? PLAN_LIMITS.guest : PLAN_LIMITS.user;
  const phase = documentPhase(document);
  const coverage = coverageReport((shown ?? active).coverage);
  const notices: ReactNode[] = [];

  if (earlier) {
    notices.push(
      <StatusLine key="earlier" tone="caution" icon={HistoryIcon}>
        This passage was in an earlier version that has been replaced.
      </StatusLine>,
    );
  }
  if (wantsNewer) {
    notices.push(
      <StatusLine key="newer" tone="neutral" icon={ClockIcon}>
        Opening {versionLabel(active)}, which this passage comes from.
      </StatusLine>,
    );
  } else if (file.versionId !== active.id) {
    notices.push(
      <div key="replaced" className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusLine tone="neutral" icon={HistoryIcon} as="div">
          {versionLabel(active)} is ready and now answers questions. You are reading
          {shown ? ` ${versionLabel(shown)}` : " an earlier version"}.
        </StatusLine>
        <Button variant="link" className="type-ui-sm" onClick={() => void refetch()}>
          Open {versionLabel(active)}
        </Button>
      </div>,
    );
  }
  if (fileQuery.isError && !isFetching) {
    notices.push(
      <div key="refetch-failed" className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusLine tone="danger">The newer copy could not be downloaded.</StatusLine>
        <Button variant="link" className="type-ui-sm" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>,
    );
  }
  // User need 5: shown on every document that has it, whatever the brief says.
  const instructionPages = (shown ?? active).coverage?.instructionPages ?? [];
  if (instructionPages.length > 0) {
    const versionId = file.versionId;
    notices.push(
      <FlagLine
        key="instructions"
        flag={{ kind: "instructions_to_ai", pages: instructionPages, message: "" }}
        onOpenPage={(page) => onOpenPage(versionId, page)}
      />,
    );
  }
  if (phase.kind === "replacing") {
    notices.push(
      <StatusLine key="replacing" tone="neutral" icon={ClockIcon}>
        {versionLabel(phase.pending)} is being indexed ({stageDetail(phase.pending).toLowerCase()}).{" "}
        {versionLabel(phase.active)} answers questions until it is ready.
      </StatusLine>,
    );
  }
  if (phase.kind === "replace-failed") {
    notices.push(
      <StatusLine key="replace-failed" tone="caution">
        {versionLabel(phase.pending)} could not be indexed.{" "}
        {failureMessage(phase.pending.errorCode, plan, phase.pending.pageCount)}{" "}
        {versionLabel(phase.active)} still answers questions.
      </StatusLine>,
    );
  }
  if (coverage?.warnings && coverage.detail) {
    notices.push(
      <StatusLine key="coverage" tone="caution">
        {coverage.detail}
      </StatusLine>,
    );
  }

  return (
    <PdfViewer
      key={`${file.versionId}:${attempt}`}
      data={file.data}
      request={viewerRequest}
      label={`${document.title}, ${versionLabel(shown ?? active)}, pages`}
      toolbarStart={toolbarStart}
      notices={
        notices.length > 0 ? (
          <div
            role="status"
            className="flex flex-col gap-1.5 border-b border-rule bg-background px-4 py-2"
          >
            {notices}
          </div>
        ) : null
      }
      onLoadError={onLoadError}
    />
  );
}
