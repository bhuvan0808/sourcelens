"use client";

import { PLAN_LIMITS, type Usage } from "@sourcelens/shared";
import { cn } from "cn";
import { FileUpIcon, LoaderCircleIcon, PauseIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { type FileRejection, useDropzone } from "react-dropzone";

import { MonoMeta } from "@/components/common/mono-meta";
import { StatusLine } from "@/components/common/status-line";
import { HOME_FILE_ACCEPT, HOME_FILE_TYPES_LABEL } from "@/components/home/tool-card";
import { ImportErrorMessage } from "@/components/import/import-error";
import { isWorking, UploadStatus } from "@/components/library/upload-status";
import {
  isFrom,
  type LibraryUpload,
  type UploadOrigin,
} from "@/components/library/use-library-upload";
import { Button } from "@/components/ui/button";
import { AuthActionError } from "@/lib/auth/client";
import { formatBytes, formatCount, pluralize } from "@/lib/format";
import { fileImportKind } from "@/lib/import/files";
import { useImportSource, workspaceHref } from "@/lib/import/use-import-source";

const PANEL: UploadOrigin = { kind: "panel" };

const UPLOADS_PAUSED =
  "Uploads are paused for everyone because shared storage is nearly full. Reading, asking and deleting still work.";

/**
 * The library's drop target for every file the home accepts: PDF, Word, PowerPoint, text,
 * Markdown, CSV and HTML. A PDF keeps the library's own upload (`useLibraryUpload`: progress,
 * "is this a new version of …?" and its result in place); any other file goes through the home's
 * import path (`useImportSource`, converted in the browser) and stays on this page, where the list
 * shows it while it is read. Web pages, videos and pasted text come in through "Add". Checks run
 * before anything is sent; the API checks again.
 */
export function UploadPanel({
  upload,
  usage,
  isGuest,
  ready,
  className,
}: {
  upload: LibraryUpload;
  usage: Usage | undefined;
  isGuest: boolean;
  /** False until the document list has loaded, so a new-version match can be found. */
  ready: boolean;
  className?: string;
}) {
  const headingId = useId();
  const hintId = useId();
  const plan = isGuest ? PLAN_LIMITS.guest : PLAN_LIMITS.user;
  const paused = usage?.uploadsPaused ?? false;
  const atDocumentLimit = usage ? usage.documents >= usage.documentsLimit : false;
  const working = isFrom(upload.state, PANEL) && isWorking(upload.state);
  const [dropProblem, setDropProblem] = useState<string | null>(null);

  // Every signed-in page has a session, so the guest check is never needed here.
  const importer = useImportSource({
    tool: "chat",
    stay: true,
    getCaptchaToken: () =>
      Promise.reject(
        new AuthActionError("Your session has ended. Sign in again, then add the file."),
      ),
  });
  const importing = importer.busy;
  const disabled = !ready || paused || upload.busy || importing;

  const { start } = upload;
  const { importFiles, clearError } = importer;
  const onDrop = useCallback(
    (accepted: File[], rejected: FileRejection[]) => {
      // Rejected files go through our own checks too, so every refusal reads the same way.
      const files = [...accepted, ...rejected.map((rejection) => rejection.file)];
      if (files.length === 0) return;
      clearError();
      if (files.length > 1) {
        setDropProblem("Add one file at a time here, or use Add to bring in several at once.");
        return;
      }
      const file = files[0];
      const kind = fileImportKind(file);
      if (kind === null) {
        setDropProblem(
          `${file.name} is not a file SourceLens can read. Use ${HOME_FILE_TYPES_LABEL} files.`,
        );
        return;
      }
      setDropProblem(null);
      // A PDF keeps the library's upload, which can add it as a new version of a document.
      if (kind === "pdf") start(file, PANEL);
      else importFiles([file]);
    },
    [start, importFiles, clearError],
  );

  const { getRootProps, getInputProps, open, isDragActive, isDragReject } = useDropzone({
    onDrop,
    accept: HOME_FILE_ACCEPT,
    multiple: false,
    noClick: true,
    noKeyboard: true,
    disabled,
  });

  let prompt = "Drop a file here";
  if (isDragActive) prompt = isDragReject ? "This type of file cannot be added" : "Drop to add";

  let buttonHint: string | null = null;
  if (paused) buttonHint = "Uploads are paused.";
  else if (!ready) buttonHint = "Loading your library…";
  else if (upload.busy || importing) buttonHint = "Finish the current upload first.";

  return (
    <section aria-labelledby={headingId} className={cn("flex flex-col gap-3", className)}>
      <h2 id={headingId} className="sr-only">
        Add a file
      </h2>

      {paused && (
        <StatusLine tone="caution" icon={PauseIcon}>
          {UPLOADS_PAUSED}
        </StatusLine>
      )}

      <div
        {...getRootProps({
          className: cn(
            "rounded-2xl border-[1.5px] border-dashed border-primary-border dropzone-fill px-4 py-4 transition-colors duration-150 sm:px-5",
            isDragActive && !isDragReject && "border-solid border-ring bg-primary-soft",
            isDragActive && isDragReject && "border-solid border-status-error",
            (paused || !ready) && "bg-transparent",
          ),
        })}
      >
        <input {...getInputProps({ "aria-label": "File to add" })} />
        {working ? (
          <UploadStatus upload={upload} origin={PANEL} />
        ) : importing ? (
          <p role="status" className="flex items-center gap-3 type-ui text-foreground">
            <LoaderCircleIcon
              aria-hidden="true"
              className="size-5 shrink-0 animate-spin text-link motion-reduce:animate-none"
            />
            <span className="min-w-0 wrap-break-word">{importer.status ?? "Adding the file…"}</span>
          </p>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft text-foreground"
              >
                <FileUpIcon className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="type-ui font-medium text-foreground">{prompt}</p>
                <MonoMeta
                  className="mt-0.5"
                  items={[
                    HOME_FILE_TYPES_LABEL,
                    `up to ${formatBytes(plan.maxFileBytes)}`,
                    `PDFs up to ${formatCount(plan.maxPages)} pages`,
                  ]}
                />
              </div>
            </div>
            <div className="flex flex-col items-start gap-1 sm:items-end">
              <Button
                variant="outline"
                onClick={open}
                disabled={disabled}
                focusableWhenDisabled
                aria-describedby={buttonHint ? hintId : undefined}
              >
                Choose a file
              </Button>
              {buttonHint && (
                <p id={hintId} className="type-ui-sm text-muted-foreground">
                  {buttonHint}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {!working && <UploadStatus upload={upload} origin={PANEL} />}
      {dropProblem && !working && (
        <div role="alert">
          <StatusLine tone="danger">{dropProblem}</StatusLine>
        </div>
      )}
      {importer.error && !importing && (
        <div role="alert" className="type-ui-sm text-foreground">
          <ImportErrorMessage error={importer.error} onRetry={importer.retry} />
        </div>
      )}
      {importer.added && !importing && (
        <div role="status">
          <StatusLine tone="verified">
            Added {importer.added.label}. It is being read now and shows in the list below.{" "}
            <Link
              href={workspaceHref("chat", importer.added.documentId)}
              className="text-link underline underline-offset-3 hover:decoration-2"
            >
              Open it
            </Link>
          </StatusLine>
        </div>
      )}

      {usage && (
        <MonoMeta
          items={[
            `${formatCount(usage.documents)} of ${pluralize(usage.documentsLimit, "document")}`,
            `${formatBytes(usage.storageBytes)} of ${formatBytes(usage.storageLimit)} used`,
            "samples not counted",
          ]}
        />
      )}
      {atDocumentLimit && !paused && (
        <StatusLine tone="caution">
          {isGuest ? (
            <>
              A guest workspace holds{" "}
              {pluralize(usage?.documentsLimit ?? plan.maxDocuments, "document")}. Delete one,
              upload a new version of one you have, or{" "}
              <Link
                href="/account#keep-workspace-title"
                className="text-link underline underline-offset-3 hover:decoration-2"
              >
                link a Google account
              </Link>{" "}
              for room for {formatCount(PLAN_LIMITS.user.maxDocuments)}.
            </>
          ) : (
            <>
              You have reached your limit of{" "}
              {pluralize(usage?.documentsLimit ?? plan.maxDocuments, "document")}. Delete one to add
              another, or upload a new version of one you have.
            </>
          )}
        </StatusLine>
      )}
    </section>
  );
}
