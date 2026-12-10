// Writer, brief and judge output schemas (docs/DECISIONS.md 5.2 and 5.5). The JSON schemas are
// what the provider sees; the Zod schemas are the structural check our own parse always runs.
// Neither carries document text: the ID enum holds labels such as "P1.2" only.
import type { JSONSchema7 } from "ai";
import { z } from "zod";
import type { SchemaLevel } from "../llm/types.js";

export const MAX_WRITER_SENTENCES = 12;
export const MAX_CITES = 3;
export const MAX_FIELD_CHARS = 600;
export const MAX_MISSING_CHARS = 300;

const SentenceZ = z.object({
  cite: z.array(z.string()).max(MAX_CITES),
  quote: z.string().max(MAX_FIELD_CHARS),
  text: z.string().max(MAX_FIELD_CHARS),
});

export const WriterOutputZ = z.object({
  status: z.enum(["answered", "partial", "insufficient_evidence"]),
  missing: z.string().max(MAX_MISSING_CHARS),
  sentences: z.array(SentenceZ).max(MAX_WRITER_SENTENCES),
});

export const BriefWriterOutputZ = z.object({
  summary: z.array(SentenceZ).max(8),
  facts: z.array(SentenceZ).max(MAX_WRITER_SENTENCES),
  questions: z
    .array(z.object({ fact: z.number().int(), text: z.string().max(300) }))
    .max(MAX_WRITER_SENTENCES),
});

export const JudgeOutputZ = z.object({
  verdicts: z
    .array(
      z.object({
        n: z.number().int(),
        label: z.enum(["supported", "partially_supported", "unsupported"]),
        reason: z.string(),
      }),
    )
    .max(64),
  answers_question: z.enum(["yes", "partly", "no"]),
});

function citeItems(ids: readonly string[] | null): JSONSchema7 {
  return ids && ids.length > 0 ? { type: "string", enum: [...ids] } : { type: "string" };
}

function sentenceSchema(ids: readonly string[] | null): JSONSchema7 {
  return {
    type: "object",
    additionalProperties: false,
    required: ["cite", "quote", "text"],
    properties: {
      cite: { type: "array", items: citeItems(ids) },
      quote: { type: "string" },
      text: { type: "string" },
    },
  };
}

/**
 * The writer schema at a level: 0 with the ID enum, 1 with plain string IDs, 2 none (JSON mode;
 * the shape is spelled out in the instructions). Level 0 without IDs falls back to level 1.
 */
export function writerSchema(
  level: SchemaLevel,
  ids: readonly string[] | null,
): JSONSchema7 | null {
  if (level === 2) return null;
  return {
    type: "object",
    additionalProperties: false,
    required: ["status", "missing", "sentences"],
    properties: {
      status: { type: "string", enum: ["answered", "partial", "insufficient_evidence"] },
      missing: { type: "string" },
      sentences: { type: "array", items: sentenceSchema(level === 0 ? ids : null) },
    },
  };
}

/** The brief writer schema, with `$defs` inlined (accepted by every provider). */
export function briefSchema(level: SchemaLevel, ids: readonly string[] | null): JSONSchema7 | null {
  if (level === 2) return null;
  const sentence = sentenceSchema(level === 0 ? ids : null);
  return {
    type: "object",
    additionalProperties: false,
    required: ["summary", "facts", "questions"],
    properties: {
      summary: { type: "array", items: sentence },
      facts: { type: "array", items: sentence },
      questions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["fact", "text"],
          properties: { fact: { type: "integer" }, text: { type: "string" } },
        },
      },
    },
  };
}

export function judgeSchema(level: SchemaLevel): JSONSchema7 | null {
  if (level === 2) return null;
  return {
    type: "object",
    additionalProperties: false,
    required: ["verdicts", "answers_question"],
    properties: {
      verdicts: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["n", "label", "reason"],
          properties: {
            n: { type: "integer" },
            label: { type: "string", enum: ["supported", "partially_supported", "unsupported"] },
            reason: { type: "string" },
          },
        },
      },
      answers_question: { type: "string", enum: ["yes", "partly", "no"] },
    },
  };
}
