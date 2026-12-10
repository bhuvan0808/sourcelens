"use client";

import {
  type DocumentList,
  type DocumentSummary,
  PLAN_LIMITS,
  type Usage,
  type VersionSummary,
} from "@sourcelens/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { isInFlight } from "@/components/library/document-state";
import { findVersionMatch, type VersionMatch } from "@/components/library/version-match";
import { ApiError, isAbortError } from "@/lib/api/client";
import { cancelVersion, listDocuments } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import {
  type UploadPhase,
  type UploadProgress,
  uploadPdf,
  validatePdfFile,
} from "@/lib/api/upload";
import { formatBytes } from "@/lib/format";

/** Where the person started the upload: its progress and questions are shown there. */
export type UploadOrigin = { kind: "panel" } | { kind: "row"; documentId: string };

export type UploadTarget =
  | { kind: "new" }
  | { kind: "version"; documentId: string; title: string; activeVersionNo: number | null };

export type VersionTarget = Extract<UploadTarget, { kind: "version" }>;

interface Base {
  file: File;
  origin: UploadOrigin;
}

export type UploadState =
  | { step: "idle" }
  /** Reading the first bytes of the file and comparing its name with the library. */
  | (Base & { step: "checking" })
  /** "Is this a new version of …?" Nothing is uploaded until the person answers. */
  | (Base & { step: "confirm"; match: VersionMatch })
  | (Base & { step: "uploading"; target: UploadTarget; progress: UploadProgress | null })
  /** The API refused a second replacement (409): offer to cancel the one in flight. */
  | (Base & {
      step: "conflict";
      target: VersionTarget;
      inFlight: VersionSummary;
      cancelling: boolean;
      error: unknown;
    })
  | (Base & { step: "cancelled"; target: UploadTarget })
  | (Base & {
      step: "done";
      target: UploadTarget;
      outcome: "queued" | "identical";
      documentId: string;
      /** The new version, or for "identical" the active version the file matched. */
      versionNo: number;
    })
  | (Base & { step: "failed"; target: UploadTarget | null; error: unknown });

export interface LibraryUpload {
  state: UploadState;
  /** One upload or one open question at a time. */
  busy: boolean;
  start: (file: File, origin: UploadOrigin) => void;
  /** "Replace it": upload as a new version of the matched document. */
  replaceMatch: () => void;
  /** "Keep both": upload as a new document. */
  keepBoth: () => void;
  /** Stops the upload; the half-made version is cancelled by `uploadPdf`. */
  cancel: () => void;
  /** Cancels the version already in flight, then uploads this file in its place. */
  replaceInFlight: () => void;
  /** After a failure: the same file, to the same place, again. */
  retry: () => void;
  dismiss: () => void;
  /** Uploads the file used last for this document again. False when this page no longer has it. */
  retryWithSameFile: (documentId: string) => boolean;
}

const UPLOADS_PAUSED =
  "Uploads are paused for everyone because shared storage is nearly full. Reading, asking and deleting still work.";

function clientError(code: ApiError["code"], message: string): ApiError {
  return new ApiError({ status: 0, code, message, retryable: false });
}

export function versionTarget(doc: DocumentSummary): VersionTarget {
  return {
    kind: "version",
    documentId: doc.id,
    title: doc.title,
    activeVersionNo: doc.activeVersion?.versionNo ?? null,
  };
}

/** The plan checks the API would make, made first so a doomed upload never starts. */
function limitProblem(
  file: File,
  target: UploadTarget,
  usage: Usage | undefined,
  isGuest: boolean,
): ApiError | null {
  if (!usage) return null;
  if (usage.uploadsPaused) return clientError("upload_paused", UPLOADS_PAUSED);
  if (target.kind === "new" && usage.documents >= usage.documentsLimit) {
    return clientError(
      "quota_exceeded",
      isGuest
        ? `A guest workspace holds up to ${usage.documentsLimit} documents. Delete one, or link a Google account for more room.`
        : `You have reached the limit of ${usage.documentsLimit} documents. Delete one to add another, or replace one with a new version.`,
    );
  }
  if (usage.storageBytes + file.size > usage.storageLimit) {
    return clientError(
      "quota_exceeded",
      `This file would take you past your storage limit of ${formatBytes(usage.storageLimit)}. Delete a document to make room.`,
    );
  }
  return null;
}

/**
 * The library's upload flow: check the file, ask about a likely new version, upload with real
 * progress, and handle the API's "one replacement at a time" rule. State lives here; the panel
 * and the entries only render it.
 */
export function useLibraryUpload(isGuest: boolean): LibraryUpload {
  const queryClient = useQueryClient();
  const maxBytes = (isGuest ? PLAN_LIMITS.guest : PLAN_LIMITS.user).maxFileBytes;
  const [state, setState] = useState<UploadState>({ step: "idle" });

  /** Each new action takes a number; results of an older action are ignored. */
  const runRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  /** The last file uploaded to each document on this page, for "Retry". Never sent anywhere. */
  const filesRef = useRef(new Map<string, File>());

  const cachedDocuments = useCallback(
    () => queryClient.getQueryData<DocumentList>(queryKeys.documents)?.documents ?? [],
    [queryClient],
  );

  const refreshLists = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.documents });
    void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
  }, [queryClient]);

  /** The version of `documentId` still uploading or indexing, read fresh from the API. */
  const findInFlight = useCallback(
    async (documentId: string): Promise<VersionSummary | null> => {
      let documents = cachedDocuments();
      try {
        const fresh = await queryClient.fetchQuery({
          queryKey: queryKeys.documents,
          queryFn: ({ signal }) => listDocuments({ signal }),
          staleTime: 0,
        });
        documents = fresh.documents;
      } catch {
        // Fall back to what the page already has.
      }
      const pending = documents.find((doc) => doc.id === documentId)?.pendingVersion;
      return pending && isInFlight(pending) ? pending : null;
    },
    [cachedDocuments, queryClient],
  );

  const upload = useCallback(
    async (run: number, file: File, origin: UploadOrigin, target: UploadTarget) => {
      const usage = queryClient.getQueryData<Usage>(queryKeys.usage);
      const problem = limitProblem(file, target, usage, isGuest);
      if (problem) {
        setState({ step: "failed", file, origin, target, error: problem });
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      // Which step the upload reached: a 409 while "creating" is the API refusing a second version.
      const seen: { phase: UploadPhase } = { phase: "creating" };
      setState({ step: "uploading", file, origin, target, progress: null });

      try {
        const result = await uploadPdf({
          file,
          maxBytes,
          signal: controller.signal,
          ...(target.kind === "version" ? { documentId: target.documentId } : {}),
          onProgress: (progress) => {
            seen.phase = progress.phase;
            if (run !== runRef.current) return;
            setState((current) =>
              current.step === "uploading" ? { ...current, progress } : current,
            );
          },
        });
        filesRef.current.set(result.documentId, file);
        if (run !== runRef.current) return;
        setState({
          step: "done",
          file,
          origin,
          target,
          outcome: result.outcome,
          documentId: result.documentId,
          // An identical file creates nothing: the API removed the new slot and returned the
          // active version, whose number is the one to name.
          versionNo: result.outcome === "identical" ? result.version.versionNo : result.versionNo,
        });
      } catch (error) {
        if (run !== runRef.current) return;
        if (controller.signal.aborted || isAbortError(error)) {
          setState({ step: "cancelled", file, origin, target });
          return;
        }
        if (
          target.kind === "version" &&
          seen.phase === "creating" &&
          error instanceof ApiError &&
          error.code === "conflict"
        ) {
          const inFlight = await findInFlight(target.documentId);
          if (run !== runRef.current) return;
          if (inFlight) {
            setState({
              step: "conflict",
              file,
              origin,
              target,
              inFlight,
              cancelling: false,
              error: null,
            });
            return;
          }
        }
        setState({ step: "failed", file, origin, target, error });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        refreshLists();
      }
    },
    [findInFlight, isGuest, maxBytes, queryClient, refreshLists],
  );

  const start = useCallback(
    (file: File, origin: UploadOrigin) => {
      // Bytes already on the wire: a second upload would orphan the first. The controls that
      // call this are disabled meanwhile; this is the backstop.
      if (abortRef.current) return;
      runRef.current += 1;
      const run = runRef.current;
      setState({ step: "checking", file, origin });

      void (async () => {
        const problem = await validatePdfFile(file, maxBytes);
        if (run !== runRef.current) return;
        if (problem) {
          setState({ step: "failed", file, origin, target: null, error: problem });
          return;
        }
        if (queryClient.getQueryData<Usage>(queryKeys.usage)?.uploadsPaused) {
          setState({
            step: "failed",
            file,
            origin,
            target: null,
            error: clientError("upload_paused", UPLOADS_PAUSED),
          });
          return;
        }

        if (origin.kind === "row") {
          const doc = cachedDocuments().find((item) => item.id === origin.documentId);
          if (!doc) {
            setState({
              step: "failed",
              file,
              origin,
              target: null,
              error: new ApiError({
                status: 404,
                code: "not_found",
                message: "This document no longer exists.",
                retryable: false,
              }),
            });
            return;
          }
          await upload(run, file, origin, versionTarget(doc));
          return;
        }

        const match = findVersionMatch(file.name, cachedDocuments());
        if (match) {
          setState({ step: "confirm", file, origin, match });
          return;
        }
        await upload(run, file, origin, { kind: "new" });
      })();
    },
    [cachedDocuments, maxBytes, queryClient, upload],
  );

  const replaceMatch = useCallback(() => {
    if (state.step !== "confirm") return;
    runRef.current += 1;
    void upload(runRef.current, state.file, state.origin, versionTarget(state.match.document));
  }, [state, upload]);

  const keepBoth = useCallback(() => {
    if (state.step !== "confirm") return;
    runRef.current += 1;
    void upload(runRef.current, state.file, state.origin, { kind: "new" });
  }, [state, upload]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const replaceInFlight = useCallback(() => {
    if (state.step !== "conflict" || state.cancelling) return;
    const conflict = state;
    runRef.current += 1;
    const run = runRef.current;
    setState({ ...conflict, cancelling: true, error: null });

    void (async () => {
      try {
        await cancelVersion(conflict.target.documentId, conflict.inFlight.id);
      } catch (error) {
        if (run !== runRef.current) return;
        // The version may have finished or failed meanwhile, which also ends the conflict.
        const still = error instanceof ApiError && error.code === "conflict";
        const inFlight = still ? await findInFlight(conflict.target.documentId) : conflict.inFlight;
        if (run !== runRef.current) return;
        if (still && !inFlight) {
          await upload(run, conflict.file, conflict.origin, conflict.target);
          return;
        }
        setState({
          ...conflict,
          inFlight: inFlight ?? conflict.inFlight,
          cancelling: false,
          error,
        });
        refreshLists();
        return;
      }
      if (run !== runRef.current) return;
      await upload(run, conflict.file, conflict.origin, conflict.target);
    })();
  }, [findInFlight, refreshLists, state, upload]);

  const retry = useCallback(() => {
    if (state.step !== "failed") return;
    if (!state.target) {
      start(state.file, state.origin);
      return;
    }
    runRef.current += 1;
    void upload(runRef.current, state.file, state.origin, state.target);
  }, [start, state, upload]);

  const dismiss = useCallback(() => {
    runRef.current += 1;
    setState({ step: "idle" });
  }, []);

  const retryWithSameFile = useCallback(
    (documentId: string) => {
      const file = filesRef.current.get(documentId);
      if (!file) return false;
      start(file, { kind: "row", documentId });
      return true;
    },
    [start],
  );

  // Closing the tab mid-upload would leave a version stuck in "uploading": ask first.
  const uploading = state.step === "uploading";
  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  const busy =
    state.step === "checking" ||
    state.step === "confirm" ||
    state.step === "uploading" ||
    state.step === "conflict";

  return {
    state,
    busy,
    start,
    replaceMatch,
    keepBoth,
    cancel,
    replaceInFlight,
    retry,
    dismiss,
    retryWithSameFile,
  };
}

/** True when the state belongs to the given place on the page. */
export function isFrom(state: UploadState, origin: UploadOrigin): boolean {
  if (state.step === "idle") return false;
  if (origin.kind === "panel") return state.origin.kind === "panel";
  return state.origin.kind === "row" && state.origin.documentId === origin.documentId;
}
