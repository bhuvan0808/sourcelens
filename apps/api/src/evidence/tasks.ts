// StructuredTask factories for the provider chain (llm/types.ts, docs/DECISIONS.md 4.2): the
// writer, brief writer and judge. Each `build` makes units, IDs and a fresh nonce per attempt, so
// a fallback slot with a smaller evidence budget gets its own idMap; `parse` is our Zod check.
import type { BuiltPrompt, SchemaLevel, SlotSpec, StructuredTask } from "../llm/types.js";
import { InvalidOutputError } from "../llm/types.js";
import { buildBriefPrompt, buildJudgePrompt, buildWriterPrompt } from "./prompts.js";
import { BriefWriterOutputZ, JudgeOutputZ, WriterOutputZ } from "./schema.js";
import type {
  BriefWriterOutput,
  CheckedSentence,
  EvidencePassage,
  JudgeOutput,
  UnitSet,
  WriterOutput,
} from "./types.js";
import { buildUnits, selectPassages } from "./units.js";

const SHRINK = 0.6;

function charsPerToken(slot: SlotSpec): number {
  return slot.provider === "groq" ? 3.5 : 4;
}

function unitsFor(passages: readonly EvidencePassage[], slot: SlotSpec, shrink: boolean): UnitSet {
  const budget = Math.floor(slot.evidenceTokens * (shrink ? SHRINK : 1));
  return buildUnits(selectPassages(passages, budget, charsPerToken(slot)));
}

function parseWith<T>(
  schema: { safeParse(v: unknown): { success: boolean; data?: T } },
  raw: unknown,
): T {
  const r = schema.safeParse(raw);
  if (!r.success || r.data === undefined) throw new InvalidOutputError();
  return r.data;
}

function toBuilt<C>(b: ReturnType<typeof buildWriterPrompt>, context: C): BuiltPrompt<C> {
  return {
    instructions: b.instructions,
    prompt: b.prompt,
    schema: b.schema,
    schemaName: b.schemaName,
    inputTokensEstimate: b.inputTokensEstimate,
    context,
  };
}

/** The answer writer (5.1 to 5.3). Context: the attempt's units and idMap. */
export function writerTask(
  question: string,
  passages: readonly EvidencePassage[],
): StructuredTask<WriterOutput, UnitSet> {
  return {
    role: "writer",
    build(slot: SlotSpec, level: SchemaLevel, shrink: boolean) {
      const set = unitsFor(passages, slot, shrink);
      if (set.units.length === 0) return null;
      const b = buildWriterPrompt({
        question,
        set,
        level,
        maxEnumIds: slot.maxEnumIds,
        charsPerToken: charsPerToken(slot),
      });
      if (b.inputTokensEstimate > slot.maxInputTokens) return null;
      return toBuilt(b, set);
    },
    parse: (raw) => parseWith<WriterOutput>(WriterOutputZ, raw),
  };
}

/** The brief writer (5.2, 7.5). */
export function briefWriterTask(
  passages: readonly EvidencePassage[],
): StructuredTask<BriefWriterOutput, UnitSet> {
  return {
    role: "brief_writer",
    build(slot: SlotSpec, level: SchemaLevel, shrink: boolean) {
      const set = unitsFor(passages, slot, shrink);
      if (set.units.length === 0) return null;
      const b = buildBriefPrompt({
        set,
        level,
        maxEnumIds: slot.maxEnumIds,
        charsPerToken: charsPerToken(slot),
      });
      if (b.inputTokensEstimate > slot.maxInputTokens) return null;
      return toBuilt(b, set);
    },
    parse: (raw) => parseWith<BriefWriterOutput>(BriefWriterOutputZ, raw),
  };
}

/** The judge (5.5): the question and each statement with its cited units' full text. */
export function judgeTask(
  role: "judge" | "brief_judge",
  question: string,
  set: UnitSet,
  sentences: readonly CheckedSentence[],
): StructuredTask<JudgeOutput, null> {
  return {
    role,
    build(slot: SlotSpec, level: SchemaLevel) {
      const b = buildJudgePrompt({
        question,
        set,
        sentences,
        level,
        charsPerToken: charsPerToken(slot),
      });
      if (b.inputTokensEstimate > slot.maxInputTokens) return null;
      return toBuilt(b, null);
    },
    parse: (raw) => parseWith<JudgeOutput>(JudgeOutputZ, raw),
  };
}
