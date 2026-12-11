"use client";

import { type DocumentSummary, type Folder, PLAN_LIMITS } from "@sourcelens/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  FilesIcon,
  FolderPlusIcon,
  LoaderCircleIcon,
  SearchIcon,
  SearchXIcon,
  XIcon,
} from "lucide-react";
import { parseAsString, useQueryState } from "nuqs";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { MonoMeta } from "@/components/common/mono-meta";
import { PageContainer, PageHeader } from "@/components/common/page-header";
import { StatusLine } from "@/components/common/status-line";
import { useFolderDialogs } from "@/components/folders/folder-dialogs";
import { FolderMenu } from "@/components/folders/folder-menus";
import { ImportButton } from "@/components/import/import-button";
import { DeleteDocumentDialog } from "@/components/library/delete-document-dialog";
import { DocumentRow } from "@/components/library/document-row";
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
import { Input } from "@/components/ui/input";
import { createSamples, getUsage, listDocuments } from "@/lib/api/endpoints";
import { isOptimisticFolder, useFolders } from "@/lib/api/folders";
import { queryKeys } from "@/lib/api/query-keys";
import { useViewer } from "@/lib/auth/viewer-context";
import { formatCount, pluralize } from "@/lib/format";

/** IMPLEMENTATION.md 14.3: the list refreshes every 2 seconds while anything is on its way in. */
const POLL_MS = 2000;

/** The folder filter: every document, one folder (its id), or the documents in none. */
const ALL = "all";
const UNFILED = "unfiled";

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
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-card px-6 py-12 text-center">
      <span
        aria-hidden="true"
        className="grid size-11 place-items-center rounded-full bg-primary-soft text-foreground"
      >
        <FilesIcon className="size-5" />
      </span>
      <div className="flex flex-col gap-1.5">
        <h3 className="type-title text-foreground">No documents yet</h3>
        <p className="max-w-measure type-ui text-foreground-soft">
          Use Add to bring in a file, a web page or a video, or try the sample document first.
        </p>
      </div>
      <Button
        variant="outline"
        onClick={() => samples.mutate()}
        disabled={samples.isPending}
        aria-busy={samples.isPending || undefined}
      >
        {samples.isPending && (
          <LoaderCircleIcon
            aria-hidden="true"
            data-icon="inline-start"
            className="animate-spin motion-reduce:animate-none"
          />
        )}
        Try the sample document
      </Button>
      <InlineError error={samples.error} />
      <p className="max-w-measure type-ui-sm text-muted-foreground">
        The sample is a public document and does not count towards your limits. When the paid quota
        is used up, questions about it may go to free AI providers that can keep or review the text,
        so do not type personal details into them.
      </p>
    </div>
  );
}

/** One filter chip: a toggle button that says whether it is the current filter. */
function FilterChip({
  pressed,
  onClick,
  count,
  children,
  disabled,
}: {
  pressed: boolean;
  onClick: () => void;
  count: number;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 max-w-56 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 type-ui-sm font-medium transition-colors duration-150 disabled:cursor-default disabled:opacity-60 pointer-coarse:h-11",
        pressed
          ? "border-transparent bg-primary text-primary-foreground"
          : "border-border-strong text-foreground-soft hover:bg-hover hover:text-foreground",
      )}
    >
      <span className="min-w-0 truncate">{children}</span>
      <span
        className={cn("type-meta", pressed ? "text-primary-foreground" : "text-muted-foreground")}
      >
        {formatCount(count)}
      </span>
    </button>
  );
}

/**
 * The library (IMPLEMENTATION.md 14.3, 7.3, 9.1, 9.2, 9.4): the caller's documents with their
 * versions, pages, status and coverage; search by title; folder filters; the drop target; and the
 * actions on each entry. The list polls only while something is uploading or indexing.
 */
export function LibraryScreen() {
  const viewer = useViewer();
  const queryClient = useQueryClient();
  const plan = viewer.isGuest ? PLAN_LIMITS.guest : PLAN_LIMITS.user;
  const listHeadingId = useId();
  const searchId = useId();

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
  const foldersQuery = useFolders();
  // After a folder is deleted its chip and menu are gone; focus goes to "New folder" instead.
  const newFolderButton = useRef<HTMLButtonElement>(null);
  const dialogs = useFolderDialogs({ returnFocus: newFolderButton });

  const upload = useLibraryUpload(viewer.isGuest);
  const documents = documentsQuery.data?.documents;
  const now = documentsQuery.dataUpdatedAt;
  const folders = foldersQuery.data?.folders ?? [];

  // ?folder= keeps the filter in the address, so the sidebar can link to one folder.
  const [folderParam, setFolderParam] = useQueryState("folder", parseAsString);
  const [search, setSearch] = useState("");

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

  // A folder that is gone (deleted here or elsewhere) falls back to every document.
  const folderById = new Map(folders.map((folder) => [folder.id, folder] as const));
  const filter =
    folderParam === UNFILED
      ? UNFILED
      : folderParam && (folderById.has(folderParam) || foldersQuery.isPending)
        ? folderParam
        : ALL;
  const selectedFolder: Folder | null =
    filter !== ALL && filter !== UNFILED ? (folderById.get(filter) ?? null) : null;
  const folderOf = (doc: DocumentSummary) =>
    doc.folderId ? (folderById.get(doc.folderId) ?? null) : null;

  // ...and the address stops naming it.
  const staleFolderParam =
    folderParam !== null &&
    folderParam !== UNFILED &&
    foldersQuery.isSuccess &&
    !folderById.has(folderParam);
  useEffect(() => {
    if (staleFolderParam) void setFolderParam(null);
  }, [staleFolderParam, setFolderParam]);

  let list: ReactNode;
  if (documentsQuery.isPending) {
    list = <LoadingRows rows={3} label="Loading your documents…" className="mt-2" />;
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
    const inFolder = (doc: DocumentSummary, key: string) =>
      key === ALL ? true : key === UNFILED ? folderOf(doc) === null : doc.folderId === key;
    const needle = search.trim().toLocaleLowerCase();
    const shown = documents.filter(
      (doc) =>
        inFolder(doc, filter) && (needle === "" || doc.title.toLocaleLowerCase().includes(needle)),
    );

    list = (
      <>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="relative w-full md:max-w-sm">
              <label htmlFor={searchId} className="sr-only">
                Search by title
              </label>
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id={searchId}
                type="search"
                name="q"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search by title…"
                autoComplete="off"
                className="pl-9"
              />
            </div>
            <MonoMeta
              items={[
                pluralize(documents.length, "document"),
                inFlight > 0 && `${formatCount(inFlight)} uploading or indexing`,
                inFlight > 0 && "updates by itself",
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ul aria-label="Filter by folder" className="flex flex-wrap items-center gap-2">
              <li>
                <FilterChip
                  pressed={filter === ALL}
                  onClick={() => void setFolderParam(null)}
                  count={documents.length}
                >
                  All
                </FilterChip>
              </li>
              {folders.map((folder) => (
                <li key={folder.id} className="flex items-center gap-0.5">
                  <FilterChip
                    pressed={filter === folder.id}
                    onClick={() => void setFolderParam(folder.id)}
                    count={documents.filter((doc) => doc.folderId === folder.id).length}
                    disabled={isOptimisticFolder(folder)}
                  >
                    {folder.name}
                  </FilterChip>
                  {filter === folder.id && (
                    <FolderMenu
                      folder={folder}
                      onRename={() => dialogs.openRename(folder)}
                      onDelete={() =>
                        dialogs.openDelete(
                          folder,
                          documents.filter((doc) => doc.folderId === folder.id).length,
                        )
                      }
                    />
                  )}
                </li>
              ))}
              {folders.length > 0 && (
                <li>
                  <FilterChip
                    pressed={filter === UNFILED}
                    onClick={() => void setFolderParam(UNFILED)}
                    count={documents.filter((doc) => folderOf(doc) === null).length}
                  >
                    Unfiled
                  </FilterChip>
                </li>
              )}
            </ul>
            <Button
              ref={newFolderButton}
              variant="ghost"
              size="sm"
              onClick={() => dialogs.openCreate()}
            >
              <FolderPlusIcon aria-hidden="true" data-icon="inline-start" />
              New folder
            </Button>
          </div>
          {foldersQuery.isSuccess && folders.length === 0 && (
            <p className="type-ui-sm text-muted-foreground">
              Create a folder to group your documents.
            </p>
          )}
        </div>

        {documentsQuery.isRefetchError &&
          (isSessionEnded(documentsQuery.error) ? (
            <InlineError error={documentsQuery.error} className="mt-4" />
          ) : (
            <StatusLine tone="caution" className="mt-4">
              The list could not be refreshed. It will try again.{" "}
              <Button variant="link" size="sm" onClick={() => void documentsQuery.refetch()}>
                Refresh now
              </Button>
            </StatusLine>
          ))}

        <p role="status" aria-live="polite" className="sr-only">
          {needle !== "" || filter !== ALL ? `${pluralize(shown.length, "document")} shown.` : ""}
        </p>

        {shown.length === 0 ? (
          <div className="mt-4 flex flex-col items-center gap-3 rounded-2xl border border-border bg-card px-6 py-10 text-center">
            <span
              aria-hidden="true"
              className="grid size-11 place-items-center rounded-full bg-primary-soft text-foreground"
            >
              <SearchXIcon className="size-5" />
            </span>
            <p className="max-w-full min-w-0 type-ui text-foreground-soft wrap-anywhere">
              {needle !== ""
                ? `No documents match “${search.trim()}”${selectedFolder ? ` in ${selectedFolder.name}` : filter === UNFILED ? " among the unfiled ones" : ""}.`
                : selectedFolder
                  ? `No documents in ${selectedFolder.name} yet. Use “Move to folder” in a document’s menu to file one here.`
                  : "Every document is in a folder."}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {needle !== "" && (
                <Button variant="outline" size="sm" onClick={() => setSearch("")}>
                  <XIcon aria-hidden="true" data-icon="inline-start" />
                  Clear search
                </Button>
              )}
              {filter !== ALL && (
                <Button variant="outline" size="sm" onClick={() => void setFolderParam(null)}>
                  Show every document
                </Button>
              )}
            </div>
          </div>
        ) : (
          <ol
            aria-labelledby={listHeadingId}
            className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card"
          >
            {shown.map((doc) => (
              <DocumentRow
                key={doc.id}
                doc={doc}
                folder={filter === ALL ? folderOf(doc) : null}
                plan={plan}
                now={now}
                upload={upload}
                onReplace={chooseFileFor}
                onRetry={retry}
                onDelete={askDelete}
                onNewFolder={(target) => dialogs.openCreate(target.id)}
              />
            ))}
          </ol>
        )}
      </>
    );
  }

  return (
    <PageContainer className="md:py-10">
      <PageHeader
        title="Library"
        description="Your documents, their versions and what was read from each."
        actions={<ImportButton />}
        className="border-b-0 pb-0"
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

      <UploadPanel
        upload={upload}
        usage={usageQuery.data}
        isGuest={viewer.isGuest}
        ready={!documentsQuery.isPending}
        className="mt-8"
      />

      <section aria-labelledby={listHeadingId} className="mt-10 flex flex-col gap-4">
        <h2 id={listHeadingId} className="min-w-0 type-title text-foreground wrap-anywhere">
          {selectedFolder ? selectedFolder.name : filter === UNFILED ? "Unfiled" : "Documents"}
        </h2>
        <div>{list}</div>
      </section>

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
      {dialogs.element}
    </PageContainer>
  );
}
