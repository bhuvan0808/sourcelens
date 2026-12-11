"use client";

import type { VersionSummary } from "@sourcelens/shared";
import { cn } from "cn";
import { CircleCheckIcon, HourglassIcon, InfoIcon, type LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import { StatusLine } from "@/components/common/status-line";
import { versionLabel } from "@/components/library/document-state";
import { InlineError, uploadErrorTitle } from "@/components/library/inline-error";
import {
  isFrom,
  type LibraryUpload,
  type UploadOrigin,
  type UploadState,
} from "@/components/library/use-library-upload";
import { Button } from "@/components/ui/button";
import { Progress, ProgressLabel } from "@/components/ui/progress";
import { ApiError } from "@/lib/api/client";
import { formatBytes } from "@/lib/format";

type Step<S extends UploadState["step"]> = Extract<UploadState, { step: S }>;

/** True while the upload needs the person's attention or is running (not a finished result). */
export function isWorking(state: UploadState): boolean {
  return (
    state.step === "checking" ||
    state.step === "confirm" ||
    state.step === "uploading" ||
    state.step === "conflict"
  );
}

/** One sentence for the page's polite live region when the upload changes step; "" for none. */
export function uploadAnnouncement(state: UploadState): string {
  switch (state.step) {
    case "uploading":
      return `Uploading ${state.file.name}.`;
    case "cancelled":
      return "Upload cancelled.";
    case "done":
      return state.outcome === "identical"
        ? "Identical to the current version. Nothing was re-indexed."
        : `${state.file.name} uploaded. Indexing has started.`;
    default:
      // Questions take focus; failures are announced by their alert.
      return "";
  }
}

/** Focuses a question when it appears, so keyboard and screen-reader users land on it. */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

function FileName({ children }: { children: string }) {
  return <span className="wrap-anywhere">“{children}”</span>;
}

function inFlightPhrase(version: VersionSummary): string {
  switch (version.status) {
    case "uploading":
      return "is still uploading";
    case "queued":
      return "is queued for indexing";
    default:
      return "is still being indexed";
  }
}

function ProgressView({ state, upload }: { state: Step<"uploading">; upload: LibraryUpload }) {
  const { file, progress, target } = state;
  const total = progress?.total ?? file.size;
  const loaded = progress?.phase === "completing" ? total : (progress?.loaded ?? 0);
  const label =
    !progress || progress.phase === "creating"
      ? "Preparing the upload"
      : progress.phase === "uploading"
        ? "Uploading"
        : "Confirming the upload";
  const amount = `${formatBytes(loaded)} of ${formatBytes(total)}`;

  return (
    <div className="flex flex-col gap-3">
      <Progress value={loaded} min={0} max={Math.max(total, 1)} aria-valuetext={amount}>
        <ProgressLabel className="min-w-0 flex-1">
          {label} <FileName>{file.name}</FileName>…
        </ProgressLabel>
        <span className="ml-auto type-meta text-muted-foreground">{amount}</span>
      </Progress>
      {target.kind === "version" && (
        <p className="type-ui-sm text-muted-foreground">
          As a new version of <span className="font-medium text-foreground">{target.title}</span>.
          {target.activeVersionNo !== null &&
            ` v${target.activeVersionNo} keeps answering until the new version is indexed.`}
        </p>
      )}
      <div>
        <Button variant="outline" size="sm" onClick={upload.cancel}>
          Cancel upload
        </Button>
      </div>
    </div>
  );
}

function VersionQuestion({ state, upload }: { state: Step<"confirm">; upload: LibraryUpload }) {
  const ref = useFocusOnMount<HTMLFieldSetElement>();
  const { document } = state.match;
  const active = document.activeVersion;
  const headingId = `version-question-${document.id}`;

  return (
    <fieldset
      ref={ref}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3"
    >
      <p id={headingId} className="type-reading text-foreground">
        Is this a new version of <em>{document.title}</em>?
      </p>
      <p className="max-w-measure type-ui-sm text-muted-foreground">
        The name <FileName>{state.file.name}</FileName> is close to a document you already have.
        Replacing keeps its place in your library and its saved answers;{" "}
        {active
          ? `${versionLabel(active)} keeps answering until the new version is indexed, then its pages and passages are removed.`
          : "the new version answers once it is indexed."}{" "}
        Keeping both adds this file as a separate document.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={upload.replaceMatch}>
          Replace it
        </Button>
        <Button variant="outline" onClick={upload.keepBoth}>
          Keep both
        </Button>
        <Button variant="link" onClick={upload.dismiss} className="ml-2">
          Cancel
        </Button>
      </div>
    </fieldset>
  );
}

function ConflictQuestion({ state, upload }: { state: Step<"conflict">; upload: LibraryUpload }) {
  const ref = useFocusOnMount<HTMLFieldSetElement>();
  const pending = versionLabel(state.inFlight);
  const headingId = `conflict-question-${state.target.documentId}`;

  return (
    <fieldset
      ref={ref}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3"
    >
      <StatusLine tone="caution" as="div">
        <span id={headingId} className="font-medium">
          {pending} of {state.target.title} {inFlightPhrase(state.inFlight)}.
        </span>
      </StatusLine>
      <p className="max-w-measure type-ui-sm text-muted-foreground">
        Only one new version can be on its way at a time. Cancel {pending} and upload{" "}
        <FileName>{state.file.name}</FileName> instead, or keep {pending} and leave this file.
      </p>
      <InlineError error={state.error} title={uploadErrorTitle(state.error)} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={upload.replaceInFlight} disabled={state.cancelling}>
          {state.cancelling ? `Cancelling ${pending}…` : `Cancel ${pending} and upload this file`}
        </Button>
        <Button
          variant="link"
          onClick={upload.dismiss}
          disabled={state.cancelling}
          className="ml-2"
        >
          Keep {pending}
        </Button>
      </div>
    </fieldset>
  );
}

function Result({
  tone,
  icon,
  children,
  onDismiss,
}: {
  tone: "verified" | "neutral";
  icon?: LucideIcon;
  children: ReactNode;
  onDismiss: () => void;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <StatusLine tone={tone} icon={icon} as="div" className="min-w-0 flex-1 text-foreground">
        {children}
      </StatusLine>
      <Button variant="link" size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

function DoneView({ state, upload }: { state: Step<"done">; upload: LibraryUpload }) {
  const { target } = state;
  // In a document's own row the title is right above, so the sentence does not repeat it.
  const ofTitle =
    target.kind === "version" && state.origin.kind !== "row" ? ` of ${target.title}` : "";
  if (state.outcome === "identical") {
    return (
      <Result tone="neutral" icon={InfoIcon} onDismiss={upload.dismiss}>
        <span className="block">Identical to the current version. Nothing was re-indexed.</span>
        <span className="mt-1 block type-meta text-muted-foreground wrap-anywhere">
          {state.file.name} matches v{state.versionNo}
          {ofTitle}
        </span>
      </Result>
    );
  }
  return (
    <Result tone="verified" icon={CircleCheckIcon} onDismiss={upload.dismiss}>
      {target.kind === "version" ? (
        <>
          <FileName>{state.file.name}</FileName> was uploaded as v{state.versionNo}
          {ofTitle}. Indexing has started
          {target.activeVersionNo !== null
            ? `; v${target.activeVersionNo} keeps answering until v${state.versionNo} is ready.`
            : "."}
        </>
      ) : (
        <>
          <FileName>{state.file.name}</FileName> was added. Indexing has started; its progress is
          shown in your documents below.
        </>
      )}
    </Result>
  );
}

function FailedView({ state, upload }: { state: Step<"failed">; upload: LibraryUpload }) {
  // Retrying helps only when the API says it can; a file the checks refused fails the same way.
  const canRetry = !(state.error instanceof ApiError) || state.error.retryable;
  return (
    <div className="flex flex-col items-start gap-2">
      <InlineError error={state.error} title={uploadErrorTitle(state.error)} />
      <div className="flex flex-wrap items-center gap-2">
        {canRetry && (
          <Button variant="outline" size="sm" onClick={upload.retry}>
            Try again
          </Button>
        )}
        <Button
          variant="link"
          size="sm"
          onClick={upload.dismiss}
          className={cn(canRetry && "ml-2")}
        >
          Dismiss
        </Button>
      </div>
    </div>
  );
}

/**
 * Where an upload stands, shown at the place it was started (the panel or a document's entry):
 * progress with real byte counts, the new-version question, the "one replacement at a time"
 * question, and the result. Renders nothing for other places.
 */
export function UploadStatus({
  upload,
  origin,
  className,
}: {
  upload: LibraryUpload;
  origin: UploadOrigin;
  className?: string;
}) {
  const { state } = upload;
  if (!isFrom(state, origin)) return null;

  let body: ReactNode;
  switch (state.step) {
    case "checking":
      body = (
        <StatusLine tone="neutral" icon={HourglassIcon}>
          Checking <FileName>{state.file.name}</FileName>…
        </StatusLine>
      );
      break;
    case "confirm":
      body = <VersionQuestion state={state} upload={upload} />;
      break;
    case "uploading":
      body = <ProgressView state={state} upload={upload} />;
      break;
    case "conflict":
      body = <ConflictQuestion state={state} upload={upload} />;
      break;
    case "cancelled":
      body = (
        <Result tone="neutral" onDismiss={upload.dismiss}>
          Upload cancelled.{" "}
          {state.target.kind === "version"
            ? `${state.target.title} is unchanged.`
            : "Nothing was added."}
        </Result>
      );
      break;
    case "done":
      body = <DoneView state={state} upload={upload} />;
      break;
    case "failed":
      body = <FailedView state={state} upload={upload} />;
      break;
    default:
      body = null;
  }
  return <div className={className}>{body}</div>;
}
