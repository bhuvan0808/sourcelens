"use client";

import {
  type DocumentDetail,
  type DocumentSummary,
  PAUSED_SUFFIX,
  type PausedReason,
  SINGLE_DOCUMENT_TOOLS,
  TOOL_LIMITS,
  type ToolKind,
  type ToolOutput,
  type ToolRequest,
  type ToolResult,
  type UpdateSettingsRequest,
} from "@sourcelens/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  CopyIcon,
  DownloadIcon,
  type LucideIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  SquareIcon,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { AbstentionView } from "@/components/answer/abstention-view";
import { AnswerNotices } from "@/components/answer/answer-notices";
import { provenanceText } from "@/components/answer/copy";
import { HIT_AREA_ROW } from "@/components/answer/hit-area";
import { ProgressTrace, StepList } from "@/components/answer/progress-trace";
import { ErrorState } from "@/components/common/error-state";
import { FreeProviderConsentDialog } from "@/components/consent/free-provider-consent";
import { useAnnouncer, useDocumentHidden, useOnline } from "@/components/conversation/hooks";
import { downloadSlidesPptx, downloadText } from "@/components/tools/download";
import {
  exportFileName,
  flashcardsCsv,
  toolMarkdown,
  toolPlainText,
} from "@/components/tools/export";
import { FlashcardsView } from "@/components/tools/flashcards-view";
import { ResearchView, SummaryView, WriterView } from "@/components/tools/prose-views";
import { SlidesView } from "@/components/tools/slides-view";
import {
  isStreamFailure,
  statementCount,
  type ToolRunState,
  toolMessageId,
  toolRunKey,
} from "@/components/tools/tool-run";
import type { ToolRuns } from "@/components/tools/use-tool-runs";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, isApiError } from "@/lib/api/client";
import { getSettings, updateSettings } from "@/lib/api/endpoints";
import { pausedReasonText } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/query-keys";
import { formatCount, pluralize } from "@/lib/format";
import type { JumpTarget } from "@/lib/jump";

export type ToolScope = "document" | "all";

/** The one sentence under each tool's name: what it does with the documents. */
const DESCRIPTIONS: Record<ToolKind, string> = {
  summary:
    "A summary of the whole document in short sections. Every statement cites the page it comes from and is checked before you see it.",
  flashcards:
    "Question and answer cards from the document, to study here or to download for Anki or Quizlet. Every answer cites its source.",
  slides:
    "A short deck from the document, ready to present or to download as PowerPoint. Every bullet cites its source.",
  writer:
    "Writes what you ask for, such as an email, a memo or an outline, using only your documents. Every sentence cites its source.",
  research:
    "Researches a topic across your documents and writes a short report in sections. Every statement cites its source.",
};

const INSTRUCTION_LABEL: Record<"writer" | "research", string> = {
  writer: "What should it write?",
  research: "What should it research?",
};

/** Generate was pressed with nothing written: shown under the field and announced, in the same words. */
const EMPTY_INSTRUCTION = "Write what you want first.";

const INSTRUCTION_PLACEHOLDER: Record<"writer" | "research", string> = {
  writer: "For example: a short email to the supplier about the payment terms",
  research: "For example: how each contract handles termination",
};

/** The counts offered in the panel; the API accepts a wider range (TOOL_LIMITS). */
const COUNT_CHOICES = {
  flashcards: { min: 5, max: 15, default: TOOL_LIMITS.flashcards.default, noun: "card" },
  slides: { min: 4, max: 10, default: TOOL_LIMITS.slides.default, noun: "slide" },
} as const;

function isReady(doc: Pick<DocumentSummary, "status" | "activeVersion">): boolean {
  return doc.status === "active" && doc.activeVersion !== null;
}

function displayError(error: unknown): unknown {
  if (!isStreamFailure(error)) return error;
  return new ApiError({
    status: 500,
    code: error.code,
    message: error.message,
    retryable: error.retryable,
  });
}

function needsConsent(error: unknown): boolean {
  return isApiError(error) && error.code === "fallback_consent_required";
}

export interface ToolPanelProps {
  kind: ToolKind;
  icon: LucideIcon;
  label: string;
  /** The open document, if any. */
  document: DocumentDetail | null;
  /** A document is open but its details are still loading. */
  documentPending?: boolean;
  /** Every document of the caller (for "all documents"). */
  documents: readonly DocumentSummary[] | undefined;
  runs: ToolRuns;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  /** An instruction handed over from the home (writer and research), filled in once. */
  initialInstruction?: string | null;
}

/**
 * One tool in the workspace's right panel (DESIGN.md section 7): what it does and its options
 * with a Generate button; then the live steps from the stream; then the result, an abstention
 * with the closest passages, or an error with a way forward. Once a result is shown, the options
 * card goes away and the same fields sit in a small "Options" popover beside Regenerate. Results
 * are kept in memory per tool and per version (use-tool-runs.ts); nothing is saved on the server.
 * Every statement shows its citation numerals, which open the cited lines in the reader. Text is
 * plain text throughout.
 */
export function ToolPanel({
  kind,
  icon: Icon,
  label,
  document,
  documentPending = false,
  documents,
  runs,
  activeJumpKey,
  onJump,
  initialInstruction,
}: ToolPanelProps) {
  const queryClient = useQueryClient();
  const online = useOnline();
  const hidden = useDocumentHidden();
  const [announcement, announce] = useAnnouncer();
  const headingId = useId();
  const instructionId = useId();
  const instructionErrorId = useId();
  const instructionRef = useRef<HTMLTextAreaElement>(null);
  const countId = useId();
  const generateRef = useRef<HTMLButtonElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  /** The Options popover's own Regenerate closed it (see its `finalFocus`). */
  const startedFromOptions = useRef(false);

  const single = SINGLE_DOCUMENT_TOOLS.includes(kind);
  const takesInstruction = kind === "writer" || kind === "research";
  const countChoice = kind === "flashcards" || kind === "slides" ? COUNT_CHOICES[kind] : null;

  const docReady = document !== null && isReady(document);
  const versionId = docReady ? (document.activeVersion?.id ?? null) : null;
  const readyCount = (documents ?? []).filter(isReady).length;

  // Writer starts on this document, Research on all documents, until the person chooses.
  const [scopeChoice, setScope] = useState<ToolScope | null>(null);
  const scope: ToolScope = scopeChoice ?? (kind === "writer" ? "document" : "all");
  // Without a document open, writer and research search everything.
  const effectiveScope: ToolScope =
    !takesInstruction || (scope === "document" && docReady) ? "document" : "all";

  const [instruction, setInstruction] = useState(() => initialInstruction?.trim() ?? "");
  const usedInitial = useRef<string | null>(null);
  useEffect(() => {
    // A hand-over from the home: fill it in once and put focus on Generate, so one key press
    // runs it. A later hand-over (back from the home with another instruction) replaces it.
    if (!initialInstruction || usedInitial.current === initialInstruction) return;
    usedInitial.current = initialInstruction;
    setInstruction(initialInstruction.trim());
    window.requestAnimationFrame(() => generateRef.current?.focus());
  }, [initialInstruction]);

  const [count, setCount] = useState<number>(countChoice?.default ?? 0);
  const [emptyTried, setEmptyTried] = useState(false);

  const scopeKey = single
    ? (versionId ?? "none")
    : effectiveScope === "document" && versionId
      ? versionId
      : "all";
  const key = toolRunKey(kind, scopeKey);
  const state = runs.get(key);
  const running = state?.phase === "running";

  // ---------- Keep focus in the panel when Stop leaves ----------
  // Stop goes away with the options card when a run ends. If focus was in this panel, it moves to
  // the result's first action (or the heading) instead of falling back to the page.
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusInside = useRef(false);
  useEffect(() => {
    // `window.document`: the `document` prop (the open document) shadows the global here.
    const page = window.document;
    const onFocusIn = (event: FocusEvent) => {
      focusInside.current =
        event.target instanceof Node && (sectionRef.current?.contains(event.target) ?? false);
    };
    page.addEventListener("focusin", onFocusIn);
    return () => page.removeEventListener("focusin", onFocusIn);
  }, []);

  // ---------- Announce the end of a run once ----------
  const watched = useRef<ToolRunState | undefined>(undefined);
  useEffect(() => {
    const before = watched.current;
    watched.current = state;
    if (before?.phase !== "running" || !state || state.phase === "running") return;
    const active = window.document.activeElement;
    if (focusInside.current && (active === null || active === window.document.body)) {
      const target =
        sectionRef.current?.querySelector<HTMLElement>("[data-tool-focus]") ?? headingRef.current;
      target?.focus();
    }
    if (state.phase === "done") {
      const n = statementCount(state.result.output);
      announce(
        `${label} ready. ${pluralize(n, "statement")}, each checked against your documents.`,
      );
    } else if (state.phase === "abstained") {
      announce(`${label}: nothing could be checked against your documents.`);
    } else if (state.phase === "stopped") {
      announce(`${label} stopped.`);
    }
  }, [state, label, announce]);

  // ---------- Running ----------
  const request = (): ToolRequest | null => {
    if (single) {
      if (!document || !docReady) return null;
      return { documentIds: [document.id], ...(countChoice ? { count } : {}) };
    }
    const text = instruction.trim();
    if (text.length === 0) return null;
    return {
      instruction: text,
      ...(effectiveScope === "document" && document ? { documentIds: [document.id] } : {}),
    };
  };

  /**
   * `fromResult`: started from the result (Regenerate, the Options popover), whose buttons leave
   * the page while it runs, so focus moves to Stop instead of falling back to the page.
   */
  const generate = (fromResult = false) => {
    if (takesInstruction && instruction.trim().length === 0) {
      setEmptyTried(true);
      announce(EMPTY_INSTRUCTION);
      // To the field that needs filling in (the card's, or the Options popover's).
      instructionRef.current?.focus();
      return false;
    }
    const body = request();
    if (!body) return false;
    setEmptyTried(false);
    runs.start(key, kind, body);
    if (fromResult) window.requestAnimationFrame(() => stopRef.current?.focus());
    return true;
  };

  // ---------- Consent for free providers (409 fallback_consent_required) ----------
  const [consentOpen, setConsentOpen] = useState(false);
  const settingsQuery = useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => getSettings({ signal }),
    enabled: consentOpen,
  });
  const allowFallback = useMutation({
    mutationFn: (body: UpdateSettingsRequest) => updateSettings(body),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKeys.settings, settings);
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
    },
  });
  const failedError = state?.phase === "failed" ? displayError(state.error) : null;
  const consentReason = isApiError(failedError) ? failedError.pausedReason : null;

  // ---------- Options: in the card before a result, in the "Options" popover after one ----------
  const hasOptions = takesInstruction || countChoice !== null;
  const optionFields = (
    <>
      {takesInstruction ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={instructionId} className="type-label text-foreground">
            {INSTRUCTION_LABEL[kind as "writer" | "research"]}
          </label>
          <Textarea
            id={instructionId}
            ref={instructionRef}
            name="instruction"
            value={instruction}
            onChange={(event) => {
              setEmptyTried(false);
              setInstruction(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              // The form decides: Generate in the card, Regenerate in the popover.
              event.currentTarget.form?.requestSubmit();
            }}
            maxLength={TOOL_LIMITS.instructionMaxChars}
            rows={3}
            placeholder={INSTRUCTION_PLACEHOLDER[kind as "writer" | "research"]}
            aria-invalid={emptyTried ? true : undefined}
            aria-describedby={emptyTried ? instructionErrorId : undefined}
            className="max-h-48"
          />
          {emptyTried ? (
            <p id={instructionErrorId} role="alert" className="type-ui-sm text-status-error">
              {EMPTY_INSTRUCTION}
            </p>
          ) : null}
        </div>
      ) : null}

      {takesInstruction ? (
        <ScopeChoice
          value={effectiveScope}
          onChange={setScope}
          documentAvailable={docReady}
          documentTitle={document?.title ?? null}
          readyCount={readyCount}
        />
      ) : null}

      {countChoice ? (
        <div className="flex items-center gap-3">
          <label htmlFor={countId} className="type-ui-sm text-foreground">
            Number of {countChoice.noun}s
          </label>
          <select
            id={countId}
            value={count}
            onChange={(event) => setCount(Number(event.target.value))}
            className="h-9 rounded-lg border border-input bg-input-background px-2 type-ui text-foreground pointer-coarse:h-11"
          >
            {Array.from(
              { length: countChoice.max - countChoice.min + 1 },
              (_, index) => countChoice.min + index,
            ).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </>
  );

  const optionsControl = (
    <Popover
      open={optionsOpen}
      onOpenChange={(open) => {
        if (open) startedFromOptions.current = false;
        setOptionsOpen(open);
      }}
    >
      <PopoverTrigger render={<Button variant="outline" size="sm" />}>
        <SlidersHorizontalIcon aria-hidden="true" />
        Options
      </PopoverTrigger>
      {/* Closed by its own Regenerate, the popover leaves focus alone: its trigger leaves the
          page while the run goes, and generate(true) moves focus to Stop. */}
      <PopoverContent align="start" className="w-80" finalFocus={() => !startedFromOptions.current}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (running) return;
            if (generate(true)) {
              startedFromOptions.current = true;
              setOptionsOpen(false);
            }
          }}
        >
          <PopoverTitle>{`${label} options`}</PopoverTitle>
          {optionFields}
          <span className="flex">
            <Button type="submit" size="sm" disabled={!online}>
              <RefreshCwIcon aria-hidden="true" />
              Regenerate
            </Button>
          </span>
        </form>
      </PopoverContent>
    </Popover>
  );

  // ---------- Layout ----------
  let blocked: ReactNode = null;
  if (single && !document && documentPending) {
    blocked = (
      <div
        role="status"
        className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4"
      >
        <span className="sr-only">Loading the document</span>
        <span aria-hidden="true" className="h-4 w-2/3 rounded-md bg-muted" />
        <span aria-hidden="true" className="h-4 w-1/2 rounded-md bg-muted" />
      </div>
    );
  } else if (single && !document) {
    blocked = (
      <PanelNote>
        Open a document to use {label.toLowerCase()}. It reads one whole document at a time.
        <span className="mt-3 flex">
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/library" />}
          >
            Go to your library
          </Button>
        </span>
      </PanelNote>
    );
  } else if (single && !docReady) {
    blocked = (
      <PanelNote>
        This document is still being indexed. {label} can start once it is ready; this page updates
        by itself.
      </PanelNote>
    );
  } else if (!single && documents && readyCount === 0) {
    blocked = (
      <PanelNote>
        Add a document first. {label} works across the documents in your library once they are
        indexed.
        <span className="mt-3 flex">
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/?new=1" />}>
            Add a document
          </Button>
        </span>
      </PanelNote>
    );
  }

  return (
    <section ref={sectionRef} aria-labelledby={headingId} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-5 px-4 py-5 sm:px-5">
          <header className="flex flex-col gap-2">
            <h2
              ref={headingRef}
              id={headingId}
              tabIndex={-1}
              className="flex items-center gap-2 type-title text-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="flex size-8 items-center justify-center rounded-full bg-primary-soft">
                <Icon aria-hidden="true" className="size-4 text-link" />
              </span>
              {label}
            </h2>
            <p className="type-ui-sm text-foreground-soft">{DESCRIPTIONS[kind]}</p>
          </header>

          {blocked ??
            // Once there is a result it is the main thing: the options move into the compact
            // "Options" popover beside Regenerate. Summary has no options at all.
            (state &&
            state.phase !== "running" &&
            (kind === "summary" || state.phase === "done") ? null : (
              <form
                className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!running) generate();
                }}
              >
                {optionFields}
                <div className="flex flex-wrap items-center gap-2">
                  {running ? (
                    <Button
                      ref={stopRef}
                      type="button"
                      variant="outline"
                      onClick={(event) => {
                        // Stopping re-renders this same button as Generate (type submit) before
                        // the browser finishes the click; without this the click would also
                        // submit the form and start a new run.
                        event.preventDefault();
                        runs.stop(key);
                      }}
                    >
                      <SquareIcon aria-hidden="true" />
                      Stop
                    </Button>
                  ) : (
                    <Button ref={generateRef} type="submit" disabled={!online}>
                      <SparklesIcon aria-hidden="true" />
                      Generate
                    </Button>
                  )}
                  {!online ? (
                    <p className="type-ui-sm text-muted-foreground">You are offline.</p>
                  ) : null}
                </div>
              </form>
            ))}

          {state ? (
            <RunBody
              kind={kind}
              label={label}
              state={state}
              paused={hidden}
              documentLabel={
                single || effectiveScope === "document"
                  ? (document?.title ?? label)
                  : "your documents"
              }
              activeJumpKey={activeJumpKey}
              onJump={onJump}
              onRegenerate={() => generate(true)}
              optionsControl={hasOptions ? optionsControl : null}
              onReviewConsent={() => setConsentOpen(true)}
              consentReason={consentReason}
              error={failedError}
            />
          ) : null}
        </div>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <FreeProviderConsentDialog
        open={consentOpen}
        onOpenChange={(open) => {
          setConsentOpen(open);
          if (!open) allowFallback.reset();
        }}
        settings={settingsQuery.data}
        settingsError={settingsQuery.error}
        onRetrySettings={() => void settingsQuery.refetch()}
        lead={`${pausedReasonText(consentReason)} Nothing has been sent to any AI provider.`}
        onAllow={(body) =>
          allowFallback.mutate(body, {
            onSuccess: () => {
              setConsentOpen(false);
              toast.success("Free providers are allowed for your account.");
              generate();
            },
          })
        }
        saving={allowFallback.isPending}
        error={allowFallback.error}
      />
    </section>
  );
}

function PanelNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col rounded-2xl border border-border bg-card p-4 type-ui text-foreground-soft">
      {children}
    </div>
  );
}

/** "This document" or "All documents", as two radio buttons that look like a segmented control. */
function ScopeChoice({
  value,
  onChange,
  documentAvailable,
  documentTitle,
  readyCount,
}: {
  value: ToolScope;
  onChange: (value: ToolScope) => void;
  documentAvailable: boolean;
  documentTitle: string | null;
  readyCount: number;
}) {
  const name = useId();
  const labelId = useId();
  const options: { value: ToolScope; label: string; disabled: boolean }[] = [
    { value: "document", label: "This document", disabled: !documentAvailable },
    { value: "all", label: "All documents", disabled: false },
  ];
  return (
    <div className="flex flex-col gap-1.5">
      <p id={labelId} className="type-label text-foreground">
        Use
      </p>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className="inline-flex w-fit gap-1 rounded-xl bg-muted p-1"
      >
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              "relative flex h-8 cursor-pointer items-center rounded-lg px-3 type-ui-sm font-medium text-muted-foreground has-checked:bg-primary-soft has-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:opacity-50 pointer-coarse:h-11",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              disabled={option.disabled}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
      <p className="type-meta wrap-break-word text-muted-foreground">
        {value === "document" && documentTitle
          ? `Only “${documentTitle}”.`
          : `${pluralize(readyCount, "ready document")} in your library.`}
      </p>
    </div>
  );
}

function RunBody({
  kind,
  label,
  state,
  paused,
  documentLabel,
  activeJumpKey,
  onJump,
  onRegenerate,
  optionsControl,
  onReviewConsent,
  consentReason,
  error,
}: {
  kind: ToolKind;
  label: string;
  state: ToolRunState;
  paused: boolean;
  documentLabel: string;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  onRegenerate: () => void;
  /** The "Options" popover shown beside Regenerate, for tools that have options. */
  optionsControl: ReactNode;
  onReviewConsent: () => void;
  consentReason: PausedReason | null;
  error: unknown;
}) {
  switch (state.phase) {
    case "running":
      return (
        <div className="flex flex-col gap-3">
          <p className="type-label text-muted-foreground">Working on it</p>
          <ProgressTrace lines={state.steps.lines} paused={paused} />
          <p className="type-meta text-muted-foreground">
            Nothing is shown until every statement has been checked.
          </p>
        </div>
      );
    case "stopped":
      return (
        <PanelNote>
          Stopped. Nothing was shown.
          <span className="mt-3 flex">
            <Button data-tool-focus variant="outline" size="sm" onClick={onRegenerate}>
              Try again
            </Button>
          </span>
        </PanelNote>
      );
    case "failed":
      if (needsConsent(error)) {
        return (
          <div className="flex flex-col gap-2 rounded-2xl border border-status-border bg-status-warning-soft p-4">
            <p className="flex items-start gap-2 type-ui font-medium text-foreground">
              <ShieldAlertIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-status-warning"
              />
              Free providers need your permission
            </p>
            <p className="type-ui-sm text-foreground-soft">
              {pausedReasonText(consentReason)} Nothing was sent to any AI provider. Free providers
              can do this instead if you allow them, but they may keep or review the text they
              receive. {PAUSED_SUFFIX}
            </p>
            <span className="mt-1 flex">
              <Button data-tool-focus variant="outline" size="sm" onClick={onReviewConsent}>
                Review free providers
              </Button>
            </span>
          </div>
        );
      }
      return <ErrorState error={error} onRetry={onRegenerate} />;
    case "abstained":
      return (
        <AbstentionView
          abstention={{ ...state.abstention, messageId: toolMessageId(state.runId) }}
          activeJumpKey={activeJumpKey}
          onJump={onJump}
          onAskAgain={onRegenerate}
          againLabel="Try again"
        />
      );
    case "done":
      return (
        <ResultBlock
          kind={kind}
          label={label}
          result={state.result}
          runId={state.runId}
          documentLabel={documentLabel}
          steps={state.steps}
          timingsMs={state.timingsMs}
          activeJumpKey={activeJumpKey}
          onJump={onJump}
          onRegenerate={onRegenerate}
          optionsControl={optionsControl}
        />
      );
  }
}

function ResultBlock({
  kind,
  label,
  result,
  runId,
  documentLabel,
  steps,
  timingsMs,
  activeJumpKey,
  onJump,
  onRegenerate,
  optionsControl,
}: {
  kind: ToolKind;
  label: string;
  result: ToolResult;
  runId: string;
  documentLabel: string;
  steps: Extract<ToolRunState, { phase: "done" }>["steps"];
  timingsMs: Readonly<Record<string, number>> | null;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  onRegenerate: () => void;
  optionsControl: ReactNode;
}) {
  const output = result.output;
  const citationProps = { messageId: toolMessageId(runId), activeJumpKey, onJump };
  const count = statementCount(output);
  const [exporting, setExporting] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toolPlainText(output));
      toast.success("Copied, with its sources.");
    } catch {
      toast.error("This browser blocked copying. Use Download instead.");
    }
  };

  const download = async () => {
    if (output.kind === "flashcards") {
      downloadText(
        flashcardsCsv(output),
        exportFileName(documentLabel, kind, "csv"),
        "text/csv;charset=utf-8",
      );
      return;
    }
    if (output.kind === "slides") {
      setExporting(true);
      try {
        await downloadSlidesPptx(output, documentLabel);
      } catch {
        toast.error("The PowerPoint file could not be made. Try again.");
      } finally {
        setExporting(false);
      }
      return;
    }
    downloadText(
      toolMarkdown(output, documentLabel),
      exportFileName(documentLabel, kind, "md"),
      "text/markdown;charset=utf-8",
    );
  };

  const downloadLabel =
    output.kind === "flashcards"
      ? "Download .csv"
      : output.kind === "slides"
        ? exporting
          ? "Making .pptx…"
          : "Download .pptx"
        : "Download .md";

  return (
    <article aria-label={`${label} result`} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <Button data-tool-focus variant="outline" size="sm" onClick={onRegenerate}>
          <RefreshCwIcon aria-hidden="true" />
          Regenerate
        </Button>
        {optionsControl}
        <Button variant="ghost" size="sm" onClick={() => void copy()}>
          <CopyIcon aria-hidden="true" />
          Copy
        </Button>
        {/* Disabled while the file is made, but still focusable: focus stays on it. */}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void download()}
          disabled={exporting}
          focusableWhenDisabled
        >
          <DownloadIcon aria-hidden="true" />
          {downloadLabel}
        </Button>
      </div>

      <OutputView output={output} {...citationProps} />

      {/* The removed count is reported once, below: a tool's count also includes statements cut
          by its length caps, so the answer notice's reason ("the cited text did not support
          them") would not always be true here. */}
      <AnswerNotices
        notices={result.notices.filter((notice) => notice.code !== "statements_removed")}
      />

      <div className="flex flex-col gap-1.5 border-t border-border pt-4">
        <p className="type-meta text-foreground-soft">
          {`${pluralize(count, "statement")} shown, each checked against the text it cites.`}
          {result.removedCount > 0
            ? ` ${pluralize(result.removedCount, "statement")} removed by the checks.`
            : ""}
        </p>
        <p className="type-meta wrap-break-word text-muted-foreground">
          {provenanceText(result.provenance)}
        </p>
        {steps.length > 0 ? (
          <details className="mt-1 type-meta text-muted-foreground">
            <summary
              className={cn("cursor-pointer select-none hover:text-foreground", HIT_AREA_ROW)}
            >
              {`How this was made (${formatCount(steps.length)} steps)`}
            </summary>
            <div className="mt-2">
              <StepList lines={steps} timingsMs={timingsMs} />
            </div>
          </details>
        ) : null}
      </div>
    </article>
  );
}

function OutputView({
  output,
  ...props
}: {
  output: ToolOutput;
  messageId: string;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
}) {
  switch (output.kind) {
    case "summary":
      return <SummaryView output={output} {...props} />;
    case "writer":
      return <WriterView output={output} {...props} />;
    case "research":
      return <ResearchView output={output} {...props} />;
    case "flashcards":
      return <FlashcardsView key={props.messageId} output={output} {...props} />;
    case "slides":
      return <SlidesView key={props.messageId} output={output} {...props} />;
  }
}
