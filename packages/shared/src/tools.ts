// Contracts for the document tools: Summary, Flashcards, Slides, AI Writer and Research.
//
// Every tool runs the same checks as an answer (invariants 6 to 10): the model writes sentences
// that cite unit IDs, code checks each quote and number, an independent judge checks each
// sentence, the lifecycle recheck confirms the sources are current, and citations are rebuilt
// from the database. A sentence that fails is dropped, never rewritten; an item left with no
// sentence is dropped. Labels (headings, slide titles, flashcard fronts) are short, plain text,
// and any number in a label must appear in the cited text of its item.
import { z } from "zod";
import {
  AbstainReason,
  CitedStatement,
  ClosestPassage,
  ErrorCode,
  Notice,
  Provenance,
} from "./api.js";
import { StepCounts, StepKey } from "./events.js";

export const ToolKind = z.enum(["summary", "flashcards", "slides", "writer", "research"]);
export type ToolKind = z.infer<typeof ToolKind>;

/** Tools that read one whole document; the others search the documents in scope. */
export const SINGLE_DOCUMENT_TOOLS: readonly ToolKind[] = ["summary", "flashcards", "slides"];

export const TOOL_LIMITS = {
  instructionMaxChars: 1_000,
  flashcards: { min: 3, max: 15, default: 8 },
  slides: { min: 3, max: 10, default: 6 },
} as const;

/**
 * POST /tools/:kind. The response is a Server-Sent Events stream (same framing as /ask).
 * - summary, flashcards, slides: exactly one document id; `instruction` is ignored.
 * - writer, research: `instruction` is required; `documentIds` omitted means every ready document.
 * - `count` applies only to flashcards and slides, within TOOL_LIMITS (the route answers 400
 *   outside them, so slides above 10 are refused although the schema allows up to 15).
 */
export const ToolRequest = z.object({
  documentIds: z.array(z.uuid()).min(1).max(20).optional(),
  instruction: z.string().trim().min(1).max(TOOL_LIMITS.instructionMaxChars).optional(),
  count: z.number().int().min(3).max(15).optional(),
});
export type ToolRequest = z.infer<typeof ToolRequest>;

/** A short plain-text label: a heading, a slide title, a deck title or a flashcard front. */
const Label = z.string().min(1).max(160);

export const SummaryOutput = z.object({
  kind: z.literal("summary"),
  sections: z
    .array(z.object({ heading: Label.nullable(), statements: z.array(CitedStatement).min(1) }))
    .min(1),
});
export const FlashcardsOutput = z.object({
  kind: z.literal("flashcards"),
  cards: z.array(z.object({ front: Label, back: z.array(CitedStatement).min(1) })).min(1),
});
export const SlidesOutput = z.object({
  kind: z.literal("slides"),
  title: Label,
  slides: z.array(z.object({ title: Label, bullets: z.array(CitedStatement).min(1) })).min(1),
});
export const WriterOutput = z.object({
  kind: z.literal("writer"),
  paragraphs: z.array(z.array(CitedStatement).min(1)).min(1),
});
export const ResearchOutput = z.object({
  kind: z.literal("research"),
  title: Label,
  sections: z
    .array(z.object({ heading: Label, statements: z.array(CitedStatement).min(1) }))
    .min(1),
});

export const ToolOutput = z.discriminatedUnion("kind", [
  SummaryOutput,
  FlashcardsOutput,
  SlidesOutput,
  WriterOutput,
  ResearchOutput,
]);
export type ToolOutput = z.infer<typeof ToolOutput>;

/** A finished tool run. Not saved: it lives in the browser until the user leaves or regenerates. */
export const ToolResult = z.object({
  output: ToolOutput,
  /** Sentences the checks removed. */
  removedCount: z.number().int().nonnegative(),
  notices: z.array(Notice),
  provenance: Provenance,
});
export type ToolResult = z.infer<typeof ToolResult>;

/** Nothing survived the checks, or nothing relevant was found. */
export const ToolAbstention = z.object({
  reason: AbstainReason,
  message: z.string(),
  closest: z.array(ClosestPassage),
});
export type ToolAbstention = z.infer<typeof ToolAbstention>;

/** Events of a POST /tools/:kind stream, in order: tool.started, step*, one result, done. */
export const ToolEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("tool.started"),
    runId: z.uuid(),
    kind: ToolKind,
    scope: z.object({ documentIds: z.array(z.uuid()) }),
  }),
  z.object({
    type: z.literal("step"),
    key: StepKey,
    status: z.enum(["started", "done", "skipped", "waiting"]),
    counts: StepCounts.optional(),
  }),
  z.object({ type: z.literal("tool.result"), result: ToolResult }),
  z.object({ type: z.literal("abstain"), abstention: ToolAbstention }),
  z.object({
    type: z.literal("error"),
    code: ErrorCode,
    message: z.string(),
    retryable: z.boolean(),
  }),
  z.object({ type: z.literal("done"), timingsMs: z.record(z.string(), z.number()) }),
]);
export type ToolEvent = z.infer<typeof ToolEvent>;
