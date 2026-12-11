import type { Abstention, Answer, AskRequest } from "@sourcelens/shared";
import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import type { AnswerRunRecord } from "@/components/answer/record-line";
import { applyStep, EMPTY_STEPS, finishSteps, type StepState } from "@/components/answer/steps";
import { askStream } from "@/lib/api/ask";
import { ApiError, isAbortError } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/query-keys";

/**
 * The question being asked now, kept outside React so it survives the conversation panel being
 * unmounted (a tab switch on a phone, a route change) and remounted. One question runs at a time.
 * Only a person's Stop aborts it. Nothing here is persisted or logged: question and answer stay
 * in this tab's memory (CLAUDE.md invariant 15).
 */

export type RunPhase = "running" | "answered" | "abstained" | "failed" | "stopped";

export interface LiveRun {
  /** React key of the turn. A saved turn reuses it once it arrives, so the element is kept. */
  readonly key: string;
  /** The viewer who asked; a different viewer never sees this run. */
  readonly ownerId: string | null;
  readonly question: string;
  readonly documentIds: readonly string[];
  /** The conversation shown when the question was asked; null for a new conversation. */
  readonly originConversationId: string | null;
  /** The conversation the server put the question in (`run.started`), once known. */
  readonly conversationId: string | null;
  /** The new conversation's id has been passed to `onConversationChange`. */
  readonly reported: boolean;
  /** The panel has shown the run's own conversation. */
  readonly acknowledged: boolean;
  /** The panel moved to another conversation while the run was in progress. */
  readonly detached: boolean;
  /** The consent dialog has been offered for this run. */
  readonly consentPrompted: boolean;
  /** Saved turns in the conversation when the question was asked. */
  readonly baseCount: number;
  readonly phase: RunPhase;
  readonly steps: StepState;
  readonly answer: Answer | null;
  readonly abstention: Abstention | null;
  /** Why the run failed: an ApiError from the response or an SSE `error` event, or a thrown error. */
  readonly error: unknown;
}

export interface RunSnapshot {
  readonly run: LiveRun | null;
  /** Bumped when a run record or turn key is stored, so readers render again. */
  readonly version: number;
}

const SERVER_SNAPSHOT: RunSnapshot = { run: null, version: 0 };

let snapshot: RunSnapshot = SERVER_SNAPSHOT;
let controller: AbortController | null = null;
let sequence = 0;
const listeners = new Set<() => void>();

/** Message id → React key of the turn that showed it live. */
const turnKeys = new Map<string, string>();
/** Message id → the steps and timings this tab saw for it. */
const runRecords = new Map<string, AnswerRunRecord>();
const REMEMBERED = 100;

function emit(next: RunSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): RunSnapshot {
  return snapshot;
}

function getServerSnapshot(): RunSnapshot {
  return SERVER_SNAPSHOT;
}

/** The current run, shared by every mounted conversation panel. */
export function useRunSnapshot(): RunSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

function remember<T>(map: Map<string, T>, id: string, value: T): void {
  map.delete(id);
  map.set(id, value);
  while (map.size > REMEMBERED) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
}

function update(key: string, change: (run: LiveRun) => LiveRun, bump = false): void {
  const run = snapshot.run;
  if (!run || run.key !== key) {
    if (bump) emit({ run, version: snapshot.version + 1 });
    return;
  }
  const next = change(run);
  if (next === run && !bump) return;
  emit({ run: next, version: snapshot.version + (bump ? 1 : 0) });
}

/** The React key a saved turn should use, when this tab showed it live. */
export function turnKeyFor(messageId: string): string | undefined {
  return turnKeys.get(messageId);
}

/** The steps and timings this tab saw while the answer with this id was written. */
export function runRecordFor(messageId: string): AnswerRunRecord | null {
  return runRecords.get(messageId) ?? null;
}

export function markReported(key: string): void {
  update(key, (run) => (run.reported ? run : { ...run, reported: true }));
}

export function markAcknowledged(key: string): void {
  update(key, (run) => (run.acknowledged ? run : { ...run, acknowledged: true, reported: true }));
}

export function markDetached(key: string): void {
  update(key, (run) => (run.detached ? run : { ...run, detached: true }));
}

export function markConsentPrompted(key: string): void {
  update(key, (run) => (run.consentPrompted ? run : { ...run, consentPrompted: true }));
}

/** Stops the question in progress. The server stops when the connection closes. */
export function stopRun(): void {
  controller?.abort();
}

/** Forgets everything, for example when a different person is signed in. */
export function resetRuns(): void {
  controller?.abort();
  controller = null;
  turnKeys.clear();
  runRecords.clear();
  emit({ run: null, version: snapshot.version + 1 });
}

export interface StartRunInput {
  question: string;
  documentIds: readonly string[];
  conversationId: string | null;
  /**
   * The conversation on screen was never saved (its first question was stopped or failed, so the
   * server does not know its id): ask without the id. The run still belongs to the view it was
   * asked in, and moves to the conversation the server starts, like any first question.
   */
  unsavedConversation?: boolean;
  ownerId: string | null;
  baseCount: number;
  queryClient: QueryClient;
}

/** Starts asking. Returns false, and does nothing, while another question is still running. */
export function startRun(input: StartRunInput): boolean {
  if (snapshot.run?.phase === "running") return false;
  sequence += 1;
  const key = `turn-${sequence}-${Date.now().toString(36)}`;
  const abort = new AbortController();
  controller = abort;
  emit({
    run: {
      key,
      ownerId: input.ownerId,
      question: input.question,
      documentIds: [...input.documentIds],
      originConversationId: input.conversationId,
      conversationId: input.unsavedConversation ? null : input.conversationId,
      reported: false,
      acknowledged: false,
      detached: false,
      consentPrompted: false,
      baseCount: input.baseCount,
      phase: "running",
      steps: EMPTY_STEPS,
      answer: null,
      abstention: null,
      error: null,
    },
    version: snapshot.version,
  });
  void execute(key, abort, input);
  return true;
}

/** An SSE `error` event as an ApiError. Status 500 marks it as the server's answer, not a lost connection. */
function streamError(event: {
  code: ApiError["code"];
  message: string;
  retryable: boolean;
}): ApiError {
  return new ApiError({
    status: 500,
    code: event.code,
    message: event.message,
    retryable: event.retryable,
  });
}

async function execute(key: string, abort: AbortController, input: StartRunInput): Promise<void> {
  const request: AskRequest = {
    question: input.question,
    ...(input.conversationId && !input.unsavedConversation
      ? { conversationId: input.conversationId }
      : {}),
    ...(input.documentIds.length > 0 ? { documentIds: [...input.documentIds] } : {}),
  };
  let steps: StepState = EMPTY_STEPS;
  let messageId: string | null = null;
  let finished = false;

  const settle = (id: string): void => {
    messageId = id;
    remember(turnKeys, id, key);
    remember(runRecords, id, { steps: finishSteps(steps), timingsMs: null });
  };

  try {
    await askStream(request, {
      signal: abort.signal,
      onEvent: (event) => {
        switch (event.type) {
          case "run.started":
            update(key, (run) =>
              run.conversationId === event.conversationId
                ? run
                : {
                    ...run,
                    conversationId: event.conversationId,
                    acknowledged: false,
                    reported: false,
                  },
            );
            break;
          case "step":
            if (finished) break;
            steps = applyStep(steps, event);
            update(key, (run) => ({ ...run, steps }));
            break;
          case "answer":
            if (finished) break;
            finished = true;
            settle(event.answer.messageId);
            update(
              key,
              (run) => ({
                ...run,
                phase: "answered",
                answer: event.answer,
                conversationId: run.conversationId ?? event.answer.conversationId,
              }),
              true,
            );
            break;
          case "abstain":
            if (finished) break;
            finished = true;
            settle(event.abstention.messageId);
            update(
              key,
              (run) => ({
                ...run,
                phase: "abstained",
                abstention: event.abstention,
                conversationId: run.conversationId ?? event.abstention.conversationId,
              }),
              true,
            );
            break;
          case "error":
            if (finished) break;
            finished = true;
            update(key, (run) => ({ ...run, phase: "failed", error: streamError(event) }));
            break;
          case "done":
            if (messageId !== null) {
              remember(runRecords, messageId, {
                steps: finishSteps(steps),
                timingsMs: event.timingsMs,
              });
              update(key, (run) => run, true);
            }
            break;
        }
      },
    });
    if (!finished) {
      update(key, (run) => ({
        ...run,
        phase: "failed",
        error: new ApiError({
          status: 500,
          code: "internal",
          message: "The run ended without an answer.",
          retryable: true,
        }),
      }));
    }
  } catch (error) {
    if (!finished) {
      const stopped = abort.signal.aborted || isAbortError(error);
      update(key, (run) =>
        stopped ? { ...run, phase: "stopped" } : { ...run, phase: "failed", error },
      );
    }
  } finally {
    if (controller === abort) controller = null;
    // The saved turn, the conversation list (new titles, new order) and today's usage changed.
    void input.queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
    void input.queryClient.invalidateQueries({ queryKey: queryKeys.usage });
  }
}
