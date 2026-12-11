"use client";

import {
  type DocumentList,
  PLAN_LIMITS,
  type Settings,
  TOOL_LIMITS,
  type ToolKind,
  type UpdateSettingsRequest,
} from "@sourcelens/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { isApiError } from "@/lib/api/client";
import { createSamples, getSettings, listDocuments, updateSettings } from "@/lib/api/endpoints";
import { importText, importUrl, importYoutube } from "@/lib/api/imports";
import { queryKeys } from "@/lib/api/query-keys";
import { uploadPdf } from "@/lib/api/upload";
import { signInAsGuest } from "@/lib/auth/client";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

import { ImportFileError } from "./blocks";
import { classifyPaste, convertFile, convertPastedText, fileImportKind } from "./files";
import { describeImportError, type ImportContext, type ImportErrorView } from "./messages";

/** The tool the workspace opens with after an import; "chat" adds no `tool` parameter. */
export type ImportTool = "chat" | ToolKind;

/** sessionStorage key for a writer or research instruction typed on the home (never in a URL). */
export const PENDING_INSTRUCTION_KEY = "sourcelens.pendingInstruction";

export interface PendingInstruction {
  tool: "writer" | "research";
  text: string;
}

/** The file types the home accepts, in words (for messages). */
const ACCEPTED_TYPES = "PDF, Word, PowerPoint, text, Markdown, CSV or HTML";

const NO_DOCUMENTS =
  "Add a document first. Drop a file or paste a link on the Chat tab, then try again.";

const CONSENT_DECLINED =
  "Nothing was sent. YouTube videos are transcribed by Google Gemini’s free tier, which needs your permission. Allow it to add this video, or paste the transcript as text.";

/** Files the picker turned away for their type, in words. */
function refusedMessage(count: number): string {
  return `${count === 1 ? "One file was" : `${count} files were`} not added. Use ${ACCEPTED_TYPES} files.`;
}

/** What started the work in progress, so the control that was pressed can show it. */
export type ImportActivity = "files" | "paste" | "instruction" | "samples";

const ACTIVITY: Record<ImportContext, ImportActivity> = {
  file: "files",
  web: "paste",
  youtube: "paste",
  text: "paste",
  samples: "samples",
};

export function workspaceHref(tool: ImportTool, documentId?: string | null): string {
  const params = new URLSearchParams();
  if (documentId) params.set("doc", documentId);
  if (tool !== "chat") params.set("tool", tool);
  const query = params.toString();
  return query ? `/workspace?${query}` : "/workspace";
}

export interface ImportConsentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: Settings | undefined;
  settingsError: unknown;
  onRetrySettings: () => void;
  lead: string;
  initialGemini: true;
  onAllow: (body: UpdateSettingsRequest) => void;
  saving: boolean;
  error: unknown;
}

/** The files of the last import that stayed on the page (`stay`), to name them and link to them. */
export interface ImportAdded {
  /** The first new document, which "Open" leads to. */
  documentId: string;
  /** "report.docx", or "3 files". */
  label: string;
}

export interface ImportSource {
  /** Something is being added (or the workspace is opening). */
  busy: boolean;
  /** While busy: what started it (files, the paste box, an instruction, the samples). */
  busyWith: ImportActivity | null;
  /** One polite line: what is happening now. */
  status: string | null;
  /** What went wrong and what to do next. */
  error: ImportErrorView | null;
  /**
   * Files of the last drop that were turned away for their type, in words. It stands beside the
   * progress of the files that were accepted, and the next action clears it.
   */
  rejected: string | null;
  /** With `stay`: what the last file import added; cleared when the next one starts. */
  added: ImportAdded | null;
  /** `refused`: how many files of the same drop the picker turned away for their type. */
  importFiles: (files: File[], refused?: number) => void;
  /** A YouTube video, a web page, or a link to a PDF. */
  importLink: (url: string) => void;
  importPastedText: (text: string) => void;
  /** Whatever was pasted: a YouTube link, another link, or text. */
  importPaste: (value: string) => void;
  /** Writer and research: keep the instruction for the workspace and open it. */
  startInstruction: (tool: "writer" | "research", text: string) => void;
  /** Adds the built-in samples and opens the supplier agreement. */
  addSamples: () => void;
  /** Runs the last action again. */
  retry: () => void;
  clearError: () => void;
  /** Props for FreeProviderConsentDialog, opened when a YouTube video needs Gemini consent. */
  consentDialog: ImportConsentDialogProps;
}

export interface UseImportSourceOptions {
  /** The selected tool: the workspace opens with it. */
  tool: ImportTool;
  /**
   * A Turnstile token for a guest session, used only when nobody is signed in
   * (components/import/guest-captcha.tsx).
   */
  getCaptchaToken: () => Promise<string>;
  /** Called once an import has succeeded, before the workspace opens (a dialog closes itself). */
  onImported?: () => void;
  /**
   * Files stay on this page instead of opening the workspace (the library's upload box, whose
   * list shows the new documents while they are read). `added` then names them.
   */
  stay?: boolean;
}

type Work = () => Promise<string | null | "stay">;

/**
 * One entry point for adding a source from the home card or the library: files (PDFs upload as
 * they are; other files are converted in the browser), links (YouTube videos are transcribed by
 * Gemini after consent; other links are read by the API), pasted text, the samples, and writer or
 * research instructions. Signs a signed-out person in as a guest first (Turnstile). On success
 * it refreshes the document lists and opens the workspace with the new document and the tool.
 */
export function useImportSource({
  tool,
  getCaptchaToken,
  onImported,
  stay = false,
}: UseImportSourceOptions): ImportSource {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const [navigating, startNavigation] = useTransition();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<ImportErrorView | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const [activity, setActivity] = useState<ImportActivity | null>(null);
  const [added, setAdded] = useState<ImportAdded | null>(null);
  const [consent, setConsent] = useState<{ url: string } | null>(null);

  const runningRef = useRef(false);
  const isGuestRef = useRef(false);
  const lastRef = useRef<(() => void) | null>(null);
  /** Files of the current batch already added: an error then says the earlier ones were kept. */
  const addedRef = useRef(0);

  const refreshLists = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.documents });
    void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
    void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
  };

  /** A session for the API: the current one, or a new guest session behind Turnstile. */
  const ensureSession = async () => {
    const auth = getSupabaseBrowserClient().auth;
    const { data } = await auth.getSession();
    if (data.session) {
      isGuestRef.current = data.session.user.is_anonymous === true;
      return;
    }
    setStatus("Signing you in as a guest…");
    const token = await getCaptchaToken();
    await signInAsGuest(token);
    isGuestRef.current = true;
    // The top bar and sidebar pick up the new session. The (home) layout renders the same tree
    // signed in or out, so this keeps the page, and the import in progress, mounted.
    router.refresh();
  };

  function run(context: ImportContext, work: Work, before?: () => void) {
    if (runningRef.current) return;
    lastRef.current = () => run(context, work, before);
    // A new action: what the last one left on the line (an error, refused files) goes.
    setError(null);
    setRejected(null);
    setAdded(null);
    try {
      before?.();
    } catch (cause) {
      setError(describeImportError(cause, context, { isGuest: isGuestRef.current }));
      return;
    }
    runningRef.current = true;
    addedRef.current = 0;
    setActivity(ACTIVITY[context]);
    setWorking(true);
    void (async () => {
      try {
        await ensureSession();
        const target = await work();
        refreshLists();
        if (target === "stay" || target === null) {
          setStatus(null);
          return;
        }
        onImported?.();
        setStatus("Opening the workspace…");
        startNavigation(() => router.push(target));
      } catch (cause) {
        const view = describeImportError(cause, context, { isGuest: isGuestRef.current });
        if (addedRef.current > 0) {
          view.message = `${view.message} The ${addedRef.current === 1 ? "file" : `${addedRef.current} files`} before it ${addedRef.current === 1 ? "was" : "were"} added to your library.`;
          refreshLists();
        }
        setError(view);
        setStatus(null);
      } finally {
        runningRef.current = false;
        setWorking(false);
      }
    })();
  }

  function importFiles(files: File[], refused = 0) {
    if (runningRef.current || (files.length === 0 && refused === 0)) return;
    if (files.length === 0) {
      // Nothing to add: the drop still replaces what the last action left on the line.
      setError(null);
      setAdded(null);
      setRejected(refusedMessage(refused));
      return;
    }
    importAccepted(files);
    // After `run`, which clears the line: the refusal stands beside this drop's progress.
    if (refused > 0) setRejected(refusedMessage(refused));
  }

  function importAccepted(files: File[]) {
    run(
      "file",
      async () => {
        const plan = isGuestRef.current ? PLAN_LIMITS.guest : PLAN_LIMITS.user;
        let first: string | null = null;
        for (const [index, file] of files.entries()) {
          const count = files.length > 1 ? ` (${index + 1} of ${files.length})` : "";
          const kind = fileImportKind(file);
          if (!kind) continue;
          if (kind === "pdf") {
            setStatus(`Uploading ${file.name}${count}…`);
            const result = await uploadPdf({
              file,
              maxBytes: plan.maxFileBytes,
              onProgress: ({ phase, loaded, total }) => {
                if (phase !== "uploading" || total === 0) return;
                setStatus(`Uploading ${file.name}${count}… ${Math.round((loaded / total) * 100)}%`);
              },
            });
            first ??= result.documentId;
          } else {
            setStatus(`Reading ${file.name}${count}…`);
            const { request, note } = await convertFile(file, kind, plan.maxFileBytes);
            setStatus(`Adding ${file.name}${count}…`);
            const created = await importText(request);
            if (note) toast.message(note);
            first ??= created.documentId;
          }
          addedRef.current += 1;
        }
        if (!first) return null;
        if (stay) {
          const only = files.length === 1 ? files[0] : undefined;
          setAdded({ documentId: first, label: only ? only.name : `${files.length} files` });
          return "stay";
        }
        return workspaceHref(tool, first);
      },
      () => {
        const refused = files.find((file) => fileImportKind(file) === null);
        if (refused) {
          throw new ImportFileError(
            "unsupported_type",
            `${refused.name} is not a file SourceLens can read. Use ${ACCEPTED_TYPES} files.`,
          );
        }
      },
    );
  }

  /** YouTube needs Gemini consent; `retried` is set after the person allowed it once. */
  function importYoutubeLink(url: string, retried: boolean) {
    run("youtube", async () => {
      setStatus("Transcribing the video. This can take a minute…");
      try {
        const created = await importYoutube({ url });
        return workspaceHref(tool, created.documentId);
      } catch (cause) {
        if (!retried && isApiError(cause) && cause.code === "fallback_consent_required") {
          setConsent({ url });
          return "stay";
        }
        throw cause;
      }
    });
  }

  function importLink(url: string) {
    const kind = classifyPaste(url);
    if (kind === "youtube") {
      importYoutubeLink(url.trim(), false);
      return;
    }
    run("web", async () => {
      setStatus("Reading the web page…");
      const created = await importUrl({ url: url.trim() });
      return workspaceHref(tool, created.documentId);
    });
  }

  function importPastedText(text: string) {
    let request: ReturnType<typeof convertPastedText> | null = null;
    run(
      "text",
      async () => {
        if (!request) return null;
        setStatus("Adding your text…");
        const created = await importText(request);
        return workspaceHref(tool, created.documentId);
      },
      () => {
        request = convertPastedText(text);
      },
    );
  }

  function importPaste(value: string) {
    const kind = classifyPaste(value);
    if (kind === "youtube" || kind === "web") importLink(value);
    else if (kind === "text") importPastedText(value);
  }

  function startInstruction(instructionTool: "writer" | "research", text: string) {
    const instruction = text.trim().slice(0, TOOL_LIMITS.instructionMaxChars);
    if (!instruction || runningRef.current) return;
    lastRef.current = () => startInstruction(instructionTool, text);
    setError(null);
    setRejected(null);
    runningRef.current = true;
    setActivity("instruction");
    setWorking(true);
    setStatus("Checking your documents…");
    void (async () => {
      try {
        const { data } = await getSupabaseBrowserClient().auth.getSession();
        let ready = false;
        if (data.session) {
          const list = await queryClient.fetchQuery<DocumentList>({
            queryKey: queryKeys.documents,
            queryFn: ({ signal }) => listDocuments({ signal }),
            staleTime: 5_000,
          });
          ready = list.documents.some(
            (doc) => doc.status === "active" && doc.activeVersion !== null,
          );
        }
        if (!ready) {
          setError({ message: NO_DOCUMENTS, action: null });
          setStatus(null);
          return;
        }
        const pending: PendingInstruction = { tool: instructionTool, text: instruction };
        try {
          window.sessionStorage.setItem(PENDING_INSTRUCTION_KEY, JSON.stringify(pending));
        } catch {
          // Storage is off (private mode): the workspace opens without the instruction.
        }
        setStatus("Opening the workspace…");
        startNavigation(() => router.push(workspaceHref(instructionTool)));
      } catch (cause) {
        setError(describeImportError(cause, "text", { isGuest: isGuestRef.current }));
        setStatus(null);
      } finally {
        runningRef.current = false;
        setWorking(false);
      }
    })();
  }

  function addSamples() {
    run("samples", async () => {
      setStatus("Adding the sample documents…");
      const { documentIds } = await createSamples();
      // The manifest lists the supplier agreement first (apps/api/samples/manifest.json).
      return workspaceHref(tool, documentIds[0] ?? null);
    });
  }

  // ---------- YouTube consent (DECISIONS.md 3.7: Gemini’s free tier needs its own consent) ----------

  const settingsQuery = useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => getSettings({ signal }),
    enabled: consent !== null,
  });

  const allowMutation = useMutation({
    mutationFn: (body: UpdateSettingsRequest) => updateSettings(body),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKeys.settings, settings);
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
    },
  });

  /**
   * "Not now": say that nothing was sent and offer the way back. "Review free providers" opens
   * the dialog again for the same video, with no request in between.
   */
  const decline = (url: string | undefined) => {
    if (url) {
      lastRef.current = () => {
        setError(null);
        setConsent({ url });
      };
    }
    setError({
      message: CONSENT_DECLINED,
      action: url ? { kind: "retry", label: "Review free providers" } : null,
    });
  };

  const consentDialog: ImportConsentDialogProps = {
    open: consent !== null,
    onOpenChange: (open) => {
      if (open) return;
      setConsent(null);
      allowMutation.reset();
      decline(consent?.url);
    },
    settings: settingsQuery.data,
    settingsError: settingsQuery.error,
    onRetrySettings: () => void settingsQuery.refetch(),
    lead: "Reading a YouTube video sends its address to Google Gemini’s free tier, which writes the transcript. Nothing has been sent yet.",
    initialGemini: true,
    onAllow: (body) => {
      const url = consent?.url;
      allowMutation.mutate(body, {
        onSuccess: () => {
          setConsent(null);
          allowMutation.reset();
          if (!url) return;
          if (body.allowGeminiFree) importYoutubeLink(url, true);
          else decline(url);
        },
      });
    },
    saving: allowMutation.isPending,
    error: allowMutation.error,
  };

  // Closing the tab mid-upload would leave a version stuck in "uploading": ask first.
  useEffect(() => {
    if (!working) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [working]);

  const busy = working || navigating;
  return {
    busy,
    busyWith: busy ? activity : null,
    status,
    error,
    rejected,
    added,
    importFiles,
    importLink,
    importPastedText,
    importPaste,
    startInstruction,
    addSamples,
    retry: () => lastRef.current?.(),
    clearError: () => {
      setError(null);
      setRejected(null);
    },
    consentDialog,
  };
}
