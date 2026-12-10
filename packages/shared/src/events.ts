// Server-Sent Events emitted by POST /ask (docs/IMPLEMENTATION.md section 8.6).
// The browser reads them with fetch + eventsource-parser; every event's `data` is one JSON object of this union.
import { z } from "zod";
import { Abstention, Answer, ErrorCode, ModelProvider } from "./api.js";

export const StepKey = z.enum(["plan", "search", "read", "write", "check", "recheck"]);
export type StepKey = z.infer<typeof StepKey>;

export const StepCounts = z.object({
  /** Documents in scope ("Searching 3 documents"). */
  documents: z.number().int().nonnegative().optional(),
  queries: z.number().int().nonnegative().optional(),
  passages: z.number().int().nonnegative().optional(),
  pages: z.number().int().nonnegative().optional(),
  /** The distinct page numbers being read, ascending, at most 20 ("on pp. 4, 7, 12"). */
  pageNumbers: z.array(z.number().int().positive()).max(20).optional(),
  claims: z.number().int().nonnegative().optional(),
  removed: z.number().int().nonnegative().optional(),
  round: z.number().int().positive().optional(),
});
export type StepCounts = z.infer<typeof StepCounts>;

/** Extra detail on a step: a switch to a fallback provider, or a wait before retrying. */
export const StepDetail = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fallback"), provider: ModelProvider }),
  z.object({ kind: z.literal("waiting"), waitMs: z.number().int().nonnegative() }),
]);
export type StepDetail = z.infer<typeof StepDetail>;

export const ServerEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("run.started"),
    runId: z.uuid(),
    conversationId: z.uuid(),
    scope: z.object({ documentIds: z.array(z.uuid()) }),
  }),
  z.object({
    type: z.literal("step"),
    key: StepKey,
    status: z.enum(["started", "done", "skipped", "waiting"]),
    counts: StepCounts.optional(),
    detail: StepDetail.optional(),
  }),
  z.object({ type: z.literal("answer"), answer: Answer }),
  z.object({ type: z.literal("abstain"), abstention: Abstention }),
  z.object({
    type: z.literal("error"),
    code: ErrorCode,
    message: z.string(),
    retryable: z.boolean(),
  }),
  z.object({ type: z.literal("done"), timingsMs: z.record(z.string(), z.number()) }),
]);
export type ServerEvent = z.infer<typeof ServerEvent>;

/** Name used in the SSE `event:` field for every event (the type lives inside the JSON). */
export const SSE_EVENT_NAME = "message";
