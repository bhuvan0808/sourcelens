"use client";

import { PLAN_LIMITS, type Usage } from "@sourcelens/shared";
import { cn } from "cn";
import { FileUpIcon, PauseIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { type FileRejection, useDropzone } from "react-dropzone";

import { MonoMeta } from "@/components/common/mono-meta";
import { StatusLine } from "@/components/common/status-line";
import { isWorking, UploadStatus } from "@/components/library/upload-status";
import {
  isFrom,
  type LibraryUpload,
  type UploadOrigin,
} from "@/components/library/use-library-upload";
import { Button } from "@/components/ui/button";
import { formatBytes, formatCount, pluralize } from "@/lib/format";

const PANEL: UploadOrigin = { kind: "panel" };

const UPLOADS_PAUSED =
  "Uploads are paused for everyone because shared storage is nearly full. Reading, asking and deleting still work.";

/**
 * The library's drop target for PDFs (other sources come in through "Add"): a file button, the
 * plan's limits and usage, and the upload's progress, questions and result in place. Checks run before anything is sent
 * (`useLibraryUpload`); the API checks again.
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
  const disabled = !ready || paused || upload.busy;
  const [dropProblem, setDropProblem] = useState<string | null>(null);

  const { start } = upload;
  const onDrop = useCallback(
    (accepted: File[], rejected: FileRejection[]) => {
      // Rejected files go through our own checks too, so every refusal reads the same way.
      const files = [...accepted, ...rejected.map((rejection) => rejection.file)];
      if (files.length === 0) return;
      if (files.length > 1) {
        setDropProblem("Add one PDF at a time.");
        return;
      }
      setDropProblem(null);
      start(files[0], PANEL);
    },
    [start],
  );

  const { getRootProps, getInputProps, open, isDragActive, isDragReject } = useDropzone({
    onDrop,
    accept: { "application/pdf": [".pdf"] },
    multiple: false,
    noClick: true,
    noKeyboard: true,
    disabled,
  });

  let prompt = "Drop a PDF here";
  if (isDragActive) prompt = isDragReject ? "Only PDF files can be added" : "Drop to upload";

  let buttonHint: string | null = null;
  if (paused) buttonHint = "Uploads are paused.";
  else if (!ready) buttonHint = "Loading your library.";
  else if (upload.busy) buttonHint = "Finish the current upload first.";

  return (
    <section aria-labelledby={headingId} className={cn("flex flex-col gap-3", className)}>
      <h2 id={headingId} className="sr-only">
        Add a PDF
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
        <input {...getInputProps({ "aria-label": "PDF to upload" })} />
        {working ? (
          <UploadStatus upload={upload} origin={PANEL} />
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
                    "PDF only here; other sources from Add",
                    `up to ${formatBytes(plan.maxFileBytes)}`,
                    `${formatCount(plan.maxPages)} pages`,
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
                Choose a PDF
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
