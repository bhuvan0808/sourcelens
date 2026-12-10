"use client";

import { type DocumentSummary, PLAN_LIMITS } from "@sourcelens/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { MonoMeta } from "@/components/common/mono-meta";
import { PageContainer, PageHeader } from "@/components/common/page-header";
import { SectionHeading } from "@/components/common/rule";
import { StatusLine } from "@/components/common/status-line";
import { DeleteDocumentDialog } from "@/components/library/delete-document-dialog";
import { DocumentRow, ROW_GRID } from "@/components/library/document-row";
import {
  type DocumentPhase,
  documentPhase,
  isInFlight,
  isStaleUpload,
  transitionMessage,
} from "@/components/library/document-state";
import { InlineError, isSessionEnded } from "@/components/library/inline-error";
import { OfflineNotice } from "@/components/library/offline-notice";
import { UploadPanel } from "@/components/library/upload-panel";
import { uploadAnnouncement } from "@/components/library/upload-status";
import { useLibraryUpload } from "@/components/library/use-library-upload";
import { Button } from "@/components/ui/button";
import { createSamples, getUsage, listDocuments } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import { useViewer } from "@/lib/auth/viewer-context";
import { formatCount, pluralize } from "@/lib/format";

/** IMPLEMENTATION.md 14.3: the list refreshes every 2 seconds while anything is on its way in. */
const POLL_MS = 2000;

/** Uploading (unless abandoned), queued or indexing: the cases worth polling for. */
function shouldPoll(documents: readonly DocumentSummary[] | undefined, now: number): boolean {
  return (
    documents?.some((doc) =>
      [doc.pendingVersion, doc.activeVersion].some(
        (version) => version !== null && isInFlight(version) && !isStaleUpload(version, now),
      ),
    ) ?? false
  );
}

/** The empty library: the upload target sits above; this offers the built-in sample. */
function SampleOffer() {
  const queryClient = useQueryClient();
  const samples = useMutation({
    mutationFn: () => createSamples(),
    // Waiting for the list keeps the button busy until the sample appears in it.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.documents }),
        queryClient.invalidateQueries({ queryKey: queryKeys.usage }),
      ]),
  });

  return (
    <EmptyState
      label="No documents yet"
      action={
        <div className="flex flex-col items-start gap-3">
          <Button variant="outline" onClick={() => samples.mutate()} disabled={samples.isPending}>
            {samples.isPending ? "Adding the sample" : "Try the sample document"}
          </Button>
          <InlineError error={samples.error} />
          <p className="max-w-measure type-ui-sm text-muted-foreground">
            The sample is a public document and does not count towards your limits. When the paid
            quota is used up, questions about it may go to free AI providers that can keep or review
            the text, so do not type personal details into them.
          </p>
        </div>
      }
    >
      Add a PDF above to ask questions about it, or try the sample document first.
    </EmptyState>
  );
}

/**
 * The library (IMPLEMENTATION.md 14.3, 7.3, 9.1, 9.2, 9.4): a contents-page index of the
 * caller's documents with their versions, pages, status and coverage, the upload target, and
 * the actions on each entry. The list polls only while something is uploading or indexing.
 */
export function LibraryScreen() {
  const viewer = useViewer();
  const queryClient = useQueryClient();
  const plan = viewer.isGuest ? PLAN_LIMITS.guest : PLAN_LIMITS.user;
  const listHeadingId = useId();

  const documentsQuery = useQuery({
    queryKey: queryKeys.documents,
    queryFn: ({ signal }) => listDocuments({ signal }),
    // A signed-out tab stops asking; anything else (a dropped connection) keeps trying.
    refetchInterval: (query) =>
      shouldPoll(query.state.data?.documents, Date.now()) && !isSessionEnded(query.state.error)
        ? POLL_MS
        : false,
  });
  const usageQuery = useQuery({
    queryKey: queryKeys.usage,
    queryFn: ({ signal }) => getUsage({ signal }),
  });

  const upload = useLibraryUpload(viewer.isGuest);
  const documents = documentsQuery.data?.documents;
  const now = documentsQuery.dataUpdatedAt;

  // The usage figures (documents, storage) change when indexing ends; refresh them then.
  const polling = shouldPoll(documents, now);
  const wasPolling = useRef(false);
  useEffect(() => {
    if (wasPolling.current && !polling) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
    }
    wasPolling.current = polling;
  }, [polling, queryClient]);

  // Say once, politely, when something that was in flight is ready or has failed.
  const phases = useRef<Map<string, DocumentPhase> | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  useEffect(() => {
    if (!documents) return;
    const next = new Map(documents.map((doc) => [doc.id, documentPhase(doc)] as const));
    const previous = phases.current;
    phases.current = next;
    if (!previous) return;
    const messages: string[] = [];
    for (const doc of documents) {
      const before = previous.get(doc.id);
      const after = next.get(doc.id);
      const message = before && after ? transitionMessage(before, after, doc.title) : null;
      if (message) messages.push(message);
    }
    if (messages.length > 0) setStatusAnnouncement(messages.join(" "));
  }, [documents]);

  // "Replace with a new version" and "Retry" choose a file through one hidden input.
  const fileInput = useRef<HTMLInputElement>(null);
  const fileTarget = useRef<string | null>(null);
  const chooseFileFor = (doc: DocumentSummary) => {
    fileTarget.current = doc.id;
    fileInput.current?.click();
  };
  const retry = (doc: DocumentSummary) => {
    if (!upload.retryWithSameFile(doc.id)) chooseFileFor(doc);
  };

  const [deleteTarget, setDeleteTarget] = useState<DocumentSummary | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const askDelete = (doc: DocumentSummary) => {
    setDeleteTarget(doc);
    setDeleteOpen(true);
  };

  let list: ReactNode;
  if (documentsQuery.isPending) {
    list = <LoadingRows rows={3} label="Loading your documents" className="mt-2" />;
  } else if (!documents) {
    list = (
      <ErrorState
        className="mt-6"
        error={documentsQuery.error}
        onRetry={() => void documentsQuery.refetch()}
      />
    );
  } else if (documents.length === 0) {
    list = <SampleOffer />;
  } else {
    const inFlight = documents.filter((doc) => {
      const kind = documentPhase(doc).kind;
      return (
        kind === "uploading" || kind === "queued" || kind === "indexing" || kind === "replacing"
      );
    }).length;
    list = (
      <>
        <MonoMeta
          className="mt-3"
          items={[
            pluralize(documents.length, "document"),
            inFlight > 0 && `${formatCount(inFlight)} uploading or indexing`,
            inFlight > 0 && "updates by itself",
          ]}
        />
        {documentsQuery.isRefetchError &&
          (isSessionEnded(documentsQuery.error) ? (
            <InlineError error={documentsQuery.error} className="mt-3" />
          ) : (
            <StatusLine tone="caution" className="mt-3">
              The list could not be refreshed. It will try again.{" "}
              <Button variant="link" size="sm" onClick={() => void documentsQuery.refetch()}>
                Refresh now
              </Button>
            </StatusLine>
          ))}
        <div
          aria-hidden="true"
          className={`${ROW_GRID} mt-6 hidden border-b border-rule-strong pb-2 type-label text-muted-foreground md:grid`}
        >
          <span>No.</span>
          <span>Document</span>
          <span>Status</span>
          <span />
        </div>
        <ol aria-labelledby={listHeadingId} className="mt-2 md:mt-0">
          {documents.map((doc, index) => (
            <DocumentRow
              key={doc.id}
              doc={doc}
              position={index + 1}
              plan={plan}
              now={now}
              upload={upload}
              onReplace={chooseFileFor}
              onRetry={retry}
              onDelete={askDelete}
            />
          ))}
        </ol>
      </>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Library"
        description="Your documents, their versions and what was read from each."
      />

      <OfflineNotice className="mt-6">
        You are offline. The library will update when the connection returns.
      </OfflineNotice>
      <p role="status" aria-live="polite" className="sr-only">
        {statusAnnouncement}
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {uploadAnnouncement(upload.state)}
      </p>

      <div className="mt-10 flex flex-col gap-14">
        <UploadPanel
          number="01"
          upload={upload}
          usage={usageQuery.data}
          isGuest={viewer.isGuest}
          ready={!documentsQuery.isPending}
        />

        <section aria-labelledby={listHeadingId}>
          <SectionHeading number="02" id={listHeadingId}>
            Documents
          </SectionHeading>
          {list}
        </section>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        aria-label="PDF for a new version"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          const documentId = fileTarget.current;
          event.target.value = "";
          if (file && documentId) upload.start(file, { kind: "row", documentId });
        }}
      />

      <DeleteDocumentDialog
        document={deleteTarget}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
      />
    </PageContainer>
  );
}
