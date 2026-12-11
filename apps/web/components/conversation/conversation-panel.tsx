"use client";

import type { PausedReason, Turn, UpdateSettingsRequest, Usage } from "@sourcelens/shared";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { ArrowDownIcon } from "lucide-react";
import { useReducedMotion } from "motion/react";
import type * as React from "react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { shownSegments } from "@/components/answer/answer-text";
import { abstentionCopy } from "@/components/answer/copy";
import { answerRecord, recordSentence } from "@/components/answer/record";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { FreeProviderConsentDialog } from "@/components/consent/free-provider-consent";
import { Composer, type ComposerBlock } from "@/components/conversation/composer";
import { EmptyConversation, NothingToAsk } from "@/components/conversation/empty-conversation";
import { useAnnouncer, useDocumentHidden, useOnline } from "@/components/conversation/hooks";
import {
  type LiveRun,
  markAcknowledged,
  markConsentPrompted,
  markDetached,
  markReported,
  resetRuns,
  runRecordFor,
  startRun,
  stopRun,
  turnKeyFor,
  useRunSnapshot,
} from "@/components/conversation/run-store";
import {
  anyIndexing,
  askableInScope,
  notReadyReason,
  sampleStarters,
  scopeKind,
  scopeLabel,
} from "@/components/conversation/scope";
import { runIsVisible, turnItems } from "@/components/conversation/turn-items";
import { type TurnBody, TurnView } from "@/components/conversation/turn-view";
import { Button } from "@/components/ui/button";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { isApiError } from "@/lib/api/client";
import {
  getConversation,
  getSettings,
  getUsage,
  listDocuments,
  updateSettings,
} from "@/lib/api/endpoints";
import { pausedMessage, pausedReasonText } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/query-keys";
import { useOptionalViewer } from "@/lib/auth/viewer-context";
import { pluralize } from "@/lib/format";
import type { AskSignal, JumpTarget } from "@/lib/jump";

export interface ConversationPanelProps {
  /** The scope; empty means all of the caller's ready documents. */
  documentIds: string[];
  /** Null starts a new conversation. */
  conversationId: string | null;
  onConversationChange: (id: string | null) => void;
  /** A citation numeral, source line or closest passage was activated. */
  onJump: (target: JumpTarget) => void;
  /** Mark the matching numeral and source. */
  activeJumpKey: string | null;
  /** A new id means: ask this question now. */
  askSignal: AskSignal | null;
  /** The scope switch, shown in the composer. */
  scopeControl?: React.ReactNode;
  className?: string;
}

/** Ask signals already acted on, so a remount (a tab switch on a phone) never asks twice. */
const handledSignals = new WeakSet<AskSignal>();

/** The unfinished question, kept in this tab's memory across remounts. Never stored or logged. */
let keptDraft: { ownerId: string | null; text: string } = { ownerId: null, text: "" };

/** While nothing in scope can answer yet and something is being indexed, look again this often. */
const INDEXING_POLL_MS = 5_000;

/** While the daily limit or the budget pauses asking, look at usage again this often. */
const PAUSED_POLL_MS = 60_000;

function limitReached(usage: Usage | undefined): boolean {
  return (
    usage !== undefined && usage.questionsLimit > 0 && usage.questionsUsed >= usage.questionsLimit
  );
}

function askingPaused(usage: Usage | undefined): boolean {
  return limitReached(usage) || usage?.budget.state === "all_exhausted";
}

const PLACEHOLDERS = {
  one: "Ask about this document…",
  several: "Ask about these documents…",
  all: "Ask about your documents…",
} as const;

function needsConsent(error: unknown): boolean {
  return isApiError(error) && error.code === "fallback_consent_required";
}

/** Why paid answering paused, as the 409 that asked for consent says (DECISIONS.md 3.7). */
function consentPausedReason(error: unknown): PausedReason | null {
  return isApiError(error) ? error.pausedReason : null;
}

/** Saved turns oldest first, whatever order they arrive in. */
function byTime(turns: readonly Turn[]): Turn[] {
  return [...turns].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

function liveBody(run: LiveRun): TurnBody {
  switch (run.phase) {
    case "running":
      return { kind: "running", steps: run.steps.lines };
    case "answered":
      return run.answer
        ? { kind: "answer", answer: run.answer, run: runRecordFor(run.answer.messageId) }
        : { kind: "unanswered" };
    case "abstained":
      return run.abstention
        ? { kind: "abstention", abstention: run.abstention }
        : { kind: "unanswered" };
    case "failed":
      return needsConsent(run.error)
        ? { kind: "consent", pausedReason: consentPausedReason(run.error) }
        : { kind: "error", error: run.error };
    default:
      return { kind: "stopped" };
  }
}

function savedBody(turn: Turn): TurnBody {
  if (turn.status === "answered" && turn.answer) {
    return { kind: "answer", answer: turn.answer, run: runRecordFor(turn.answer.messageId) };
  }
  if (turn.status === "abstained" && turn.abstention) {
    return { kind: "abstention", abstention: turn.abstention };
  }
  return { kind: "unanswered" };
}

/**
 * What a screen reader hears when a run it watched ends. Errors are not repeated here: the
 * error block announces itself (role="alert").
 */
function resultAnnouncement(run: LiveRun): string {
  if (run.phase === "answered" && run.answer) {
    const record = answerRecord({ ...run.answer, segments: shownSegments(run.answer) });
    return `Answer ready. ${recordSentence(record)}`;
  }
  if (run.phase === "abstained" && run.abstention) {
    const copy = abstentionCopy(run.abstention.reason);
    return `${copy.title}. ${copy.message}`;
  }
  if (run.phase === "stopped") return "Stopped. No answer was shown.";
  return "";
}

/**
 * `[` and `]` move between citation numerals (DESIGN.md section 5, "Citation numeral"). Focus
 * marks the sentence; Enter opens the source in the reader.
 */
function moveBetweenCitations(event: React.KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "[" && event.key !== "]") return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
  const viewport = event.currentTarget;
  const buttons = Array.from(viewport.querySelectorAll<HTMLButtonElement>("button[data-cite]"));
  if (buttons.length === 0) return;
  const forward = event.key === "]";
  const active = document.activeElement;
  let index = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;
  if (index !== -1) {
    index += forward ? 1 : -1;
  } else if (active && active !== viewport && viewport.contains(active)) {
    index = forward
      ? buttons.findIndex(
          (button) =>
            (active.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        )
      : buttons.findLastIndex(
          (button) =>
            (active.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_PRECEDING) !== 0,
        );
  } else {
    index = forward ? 0 : buttons.length - 1;
  }
  const next = index >= 0 ? buttons[index] : undefined;
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/**
 * The asking side of the workspace (IMPLEMENTATION.md 14.3, DESIGN.md section 5): the turns of a
 * conversation, the live progress of a question, verified answers and abstentions, and the
 * composer. Nothing unverified is ever shown: the trace says what is happening, and the result
 * replaces it only when the server has checked it.
 */
export function ConversationPanel({
  documentIds,
  conversationId,
  onConversationChange,
  onJump,
  activeJumpKey,
  askSignal,
  scopeControl,
  className,
}: ConversationPanelProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const viewer = useOptionalViewer();
  const ownerId = viewer?.id ?? null;
  const online = useOnline();
  const hidden = useDocumentHidden();
  const reduceMotion = useReducedMotion() === true;
  const [announcement, announce] = useAnnouncer();
  const headingId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // ---------- The run, and which conversation is on screen ----------

  const { run: storeRun } = useRunSnapshot();
  const run = storeRun !== null && storeRun.ownerId === ownerId ? storeRun : null;

  // A run from someone else (another person signed in in this tab) is forgotten, never shown.
  useEffect(() => {
    if (storeRun !== null && storeRun.ownerId !== ownerId) resetRuns();
  }, [storeRun, ownerId]);

  // Until the parent shows the new conversation a run created, show it here anyway.
  const runAtProp = run !== null && runIsVisible(run, conversationId) ? run : null;
  const effectiveId = conversationId ?? runAtProp?.conversationId ?? null;
  const shownRun = run !== null && runIsVisible(run, effectiveId) ? run : null;

  useEffect(() => {
    if (run === null) return;
    if (run.conversationId !== null && conversationId === run.conversationId) {
      markAcknowledged(run.key);
      return;
    }
    if (!runIsVisible(run, conversationId)) {
      // The panel moved to another conversation: the run stays with its own conversation.
      if (conversationId !== run.originConversationId) markDetached(run.key);
      return;
    }
    if (!run.reported && run.conversationId !== null) {
      markReported(run.key);
      onConversationChange(run.conversationId);
    }
  }, [run, conversationId, onConversationChange]);

  // The scroller starts afresh for another conversation, but not when the run's own new
  // conversation replaces "new conversation": that is the same turn, still on screen.
  const [scroll, setScroll] = useState({ key: 0, conversationId: effectiveId });
  if (scroll.conversationId !== effectiveId) {
    const ownConversation =
      run !== null &&
      !run.acknowledged &&
      effectiveId !== null &&
      effectiveId === run.conversationId &&
      scroll.conversationId === run.originConversationId;
    setScroll({ key: ownConversation ? scroll.key : scroll.key + 1, conversationId: effectiveId });
  }

  // ---------- Data ----------

  // A conversation is saved with its first answer. While the question that starts it is still
  // running, the server does not know the id the stream announced, so asking for it would only
  // answer 404 (a red line in the console on every first question). Once the run ends the query
  // runs: it loads the saved conversation, or answers "not found" after a stop or a failure,
  // which is what `unsaved` below looks for.
  const startingHere =
    run !== null &&
    run.phase === "running" &&
    effectiveId !== null &&
    run.conversationId === effectiveId &&
    run.originConversationId !== effectiveId;
  const conversationQuery = useQuery({
    queryKey: queryKeys.conversation(effectiveId ?? "none"),
    queryFn:
      effectiveId && !startingHere
        ? ({ signal }) => getConversation(effectiveId, { signal })
        : skipToken,
  });

  const documentsQuery = useQuery({
    queryKey: queryKeys.documents,
    queryFn: ({ signal }) => listDocuments({ signal }),
    refetchInterval: (query) => {
      const documents = query.state.data?.documents;
      if (!documents) return false;
      return askableInScope(documents, documentIds).length === 0 && anyIndexing(documents)
        ? INDEXING_POLL_MS
        : false;
    },
  });

  const usageQuery = useQuery({
    queryKey: queryKeys.usage,
    queryFn: ({ signal }) => getUsage({ signal }),
    // While asking is paused, look again now and then: the allowance resets at 00:00 UTC.
    refetchInterval: (query) => (askingPaused(query.state.data) ? PAUSED_POLL_MS : false),
  });

  const conversation = effectiveId ? conversationQuery.data : undefined;
  const saved = useMemo(() => byTime(conversation?.turns ?? []), [conversation]);
  const items = turnItems(saved, shownRun, turnKeyFor);

  // ---------- Whether asking is possible ----------

  const documents = documentsQuery.data?.documents;
  const askable = documents ? askableInScope(documents, documentIds) : null;
  const usage = usageQuery.data;
  const runningAny = run?.phase === "running";
  const runningHere = shownRun?.phase === "running";
  const sessionEnded = [usageQuery.error, documentsQuery.error, conversationQuery.error].some(
    (error) => isApiError(error) && error.code === "unauthorized",
  );

  let block: ComposerBlock | null = null;
  if (runningHere) {
    block = {
      tone: "neutral",
      text: "This answer is being written and checked. Stop it to ask something else.",
    };
  } else if (runningAny) {
    block = {
      tone: "neutral",
      text: "An answer is still being written in another conversation. Stop it to ask here.",
    };
  } else if (!online) {
    block = {
      tone: "caution",
      text: "You are offline. Asking needs a connection; reading still works.",
    };
  } else if (sessionEnded) {
    block = {
      tone: "caution",
      text: "Your session has ended. Sign in again to ask; your documents are safe.",
    };
  } else if (usage && limitReached(usage)) {
    block = {
      tone: "caution",
      text: `You have asked ${pluralize(usage.questionsLimit, "question")} today, the daily limit. Asking resumes at 00:00 UTC. Reading and deleting still work.`,
    };
  } else if (usage?.budget.state === "all_exhausted") {
    // DECISIONS.md 3.7: the message for the reason; only the daily reasons promise a time.
    block = { tone: "caution", text: pausedMessage(usage.budget.pausedReason) };
  } else if (documents && askable?.length === 0) {
    block = { tone: "neutral", text: notReadyReason(documents, documentIds) };
  }

  // ---------- The draft ----------

  const [draft, setDraft] = useState(() => (keptDraft.ownerId === ownerId ? keptDraft.text : ""));
  const setDraftText = useCallback(
    (text: string) => {
      keptDraft = { ownerId, text };
      setDraft(text);
    },
    [ownerId],
  );

  const focusComposer = useCallback((selection?: { start: number; end: number }) => {
    window.requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      if (selection) textarea.setSelectionRange(selection.start, selection.end);
    });
  }, []);

  // ---------- Asking ----------

  /** Asks now, or explains why not and leaves the question in the box. True when it started. */
  const ask = (question: string): boolean => {
    const text = question.trim();
    if (text.length === 0) return false;
    if (block !== null) {
      // Keep the question for later, unless that would replace something the person typed.
      if (draft.trim().length === 0) setDraftText(text);
      focusComposer();
      announce(block.text);
      return false;
    }
    // A conversation is saved with its first answer. If that question was stopped or failed, the
    // server does not know the id the stream announced, and asking with it would answer "not
    // found": the next question starts the conversation instead.
    const unsaved =
      effectiveId !== null &&
      isApiError(conversationQuery.error) &&
      conversationQuery.error.code === "not_found" &&
      (shownRun === null || shownRun.phase === "stopped" || shownRun.phase === "failed");
    return startRun({
      question: text,
      documentIds,
      conversationId: effectiveId,
      unsavedConversation: unsaved,
      ownerId,
      baseCount: unsaved ? 0 : saved.length,
      queryClient,
    });
  };
  const askRef = useRef(ask);
  useEffect(() => {
    askRef.current = ask;
  });

  // A question from elsewhere in the workspace, such as a suggested question in a brief. It
  // waits until the documents are known, so a scope that cannot answer explains itself.
  const lastSignalId = useRef<number | null>(null);
  const documentsKnown = !documentsQuery.isPending;
  useEffect(() => {
    if (askSignal === null || !documentsKnown) return;
    if (handledSignals.has(askSignal) || lastSignalId.current === askSignal.id) return;
    handledSignals.add(askSignal);
    lastSignalId.current = askSignal.id;
    askRef.current(askSignal.question);
  }, [askSignal, documentsKnown]);

  // ---------- Results: announcements and the consent prompt ----------

  const watching = useRef<string | null>(null);
  useEffect(() => {
    if (shownRun === null) return;
    if (shownRun.phase === "running") {
      watching.current = shownRun.key;
      return;
    }
    if (watching.current !== shownRun.key) return;
    watching.current = null;
    const message = resultAnnouncement(shownRun);
    if (message) announce(message);
  }, [shownRun, announce]);

  const [consent, setConsent] = useState<{
    question: string;
    pausedReason: PausedReason | null;
  } | null>(null);
  useEffect(() => {
    if (shownRun === null || shownRun.phase !== "failed" || shownRun.consentPrompted) return;
    if (!needsConsent(shownRun.error)) return;
    markConsentPrompted(shownRun.key);
    setConsent({
      question: shownRun.question,
      pausedReason: consentPausedReason(shownRun.error),
    });
  }, [shownRun]);

  // The last prompt stays on screen while the dialog fades out.
  const [shownConsent, setShownConsent] = useState(consent);
  if (consent !== null && consent !== shownConsent) setShownConsent(consent);

  // The notice renders the consent version the server would accept now, so it is read when the
  // prompt opens (DECISIONS.md 3.7: PATCH /settings refuses any other version).
  const settingsQuery = useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => getSettings({ signal }),
    enabled: consent !== null,
  });

  const allowFallback = useMutation({
    mutationFn: (body: UpdateSettingsRequest) => updateSettings(body),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKeys.settings, settings);
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
    },
  });

  const allow = (body: UpdateSettingsRequest) => {
    const question = consent?.question ?? null;
    allowFallback.mutate(body, {
      onSuccess: () => {
        setConsent(null);
        toast.success("Free providers are allowed for your account.");
        if (question) askRef.current(question);
      },
    });
  };

  const onConsentOpenChange = (open: boolean) => {
    if (open) return;
    setConsent(null);
    allowFallback.reset();
  };

  // ---------- Layout ----------

  const kind = scopeKind(documentIds);

  let main: React.ReactNode;
  if (items.length > 0) {
    main = (
      <MessageScrollerProvider key={scroll.key} defaultScrollPosition="last-anchor">
        <MessageScroller>
          <MessageScrollerViewport aria-label="Conversation" onKeyDown={moveBetweenCitations}>
            <MessageScrollerContent role="list" className="gap-0 px-4 py-5 sm:px-5">
              {items.map((item) => {
                const question = item.kind === "live" ? item.run.question : item.turn.question;
                return (
                  <MessageScrollerItem
                    key={item.key}
                    scrollAnchor
                    role="listitem"
                    className="py-4 first:pt-0"
                  >
                    <TurnView
                      question={question}
                      body={item.kind === "live" ? liveBody(item.run) : savedBody(item.turn)}
                      animateResult={item.kind === "live"}
                      paused={hidden}
                      activeJumpKey={activeJumpKey}
                      onJump={onJump}
                      onAskAgain={() => ask(question)}
                      onReviewConsent={(pausedReason) => setConsent({ question, pausedReason })}
                    />
                  </MessageScrollerItem>
                );
              })}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton size="sm" behavior={reduceMotion ? "auto" : "smooth"}>
            <ArrowDownIcon aria-hidden="true" />
            Jump to latest
          </MessageScrollerButton>
        </MessageScroller>
      </MessageScrollerProvider>
    );
  } else {
    let state: React.ReactNode;
    if (effectiveId && conversationQuery.isPending) {
      state = <LoadingRows rows={2} label="Loading the conversation" className="py-4" />;
    } else if (effectiveId && conversationQuery.isError) {
      state =
        isApiError(conversationQuery.error) && conversationQuery.error.code === "not_found" ? (
          <EmptyState
            label="Conversation not found"
            action={
              <Button variant="outline" onClick={() => onConversationChange(null)}>
                Start a new conversation
              </Button>
            }
          >
            This conversation does not exist, or it was deleted.
          </EmptyState>
        ) : (
          <ErrorState
            error={conversationQuery.error}
            onRetry={() => void conversationQuery.refetch()}
            className="my-6"
          />
        );
    } else if (documents && askable?.length === 0) {
      state = (
        <NothingToAsk
          reason={notReadyReason(documents, documentIds)}
          noDocuments={documentIds.length === 0 && documents.length === 0}
        />
      );
    } else {
      state = (
        <EmptyConversation
          kind={kind}
          starters={
            kind === "one"
              ? sampleStarters(documents?.find((item) => item.id === documentIds[0]))
              : null
          }
          onAsk={(question) => {
            // The starter buttons leave with the empty state: focus goes to the question box.
            if (ask(question)) focusComposer();
          }}
          onPick={(question) => {
            setDraftText(question);
            const blank = question.indexOf("…");
            focusComposer(
              blank >= 0
                ? { start: blank, end: blank + 1 }
                : { start: question.length, end: question.length },
            );
          }}
        />
      );
    }
    main = <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-5">{state}</div>;
  }

  return (
    <section aria-labelledby={headingId} className={cn("flex min-h-0 flex-col", className)}>
      <h2 id={headingId} className="sr-only">
        Questions and answers
      </h2>
      <div className="relative flex min-h-0 flex-1 flex-col">{main}</div>
      <Composer
        value={draft}
        onValueChange={setDraftText}
        onAsk={(question) => {
          if (ask(question)) setDraftText("");
        }}
        onStop={stopRun}
        running={runningAny}
        block={block}
        placeholder={PLACEHOLDERS[kind]}
        scopeText={scopeLabel(documentIds)}
        scopeControl={scopeControl}
        textareaRef={textareaRef}
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <FreeProviderConsentDialog
        open={consent !== null}
        onOpenChange={onConsentOpenChange}
        settings={settingsQuery.data}
        settingsError={settingsQuery.error}
        onRetrySettings={() => void settingsQuery.refetch()}
        lead={
          shownConsent
            ? `${pausedReasonText(shownConsent.pausedReason)} Your question has not been sent to any AI provider.`
            : undefined
        }
        onAllow={allow}
        saving={allowFallback.isPending}
        error={allowFallback.error}
      />
    </section>
  );
}
