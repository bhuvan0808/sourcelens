// The tool writer as a StructuredTask for the provider chain (llm/types.ts). Like the answer
// writer (evidence/tasks.ts), each attempt builds its own units, IDs and nonce from the passages
// that fit that slot's evidence budget, so a fallback slot with a smaller budget gets its own map.
// Single-document tools take an even spread of the document; search tools take rank order.
import type { ToolKind } from "@sourcelens/shared";
import type { EvidencePassage, UnitSet } from "../evidence/types.js";
import { buildUnits, selectPassages } from "../evidence/units.js";
import type { SchemaLevel, SlotSpec, StructuredTask } from "../llm/types.js";
import { spreadWithin } from "./passages.js";
import { buildToolPrompt, parseDraft } from "./prompts.js";
import type { ToolDraft } from "./types.js";

/** The evidence share a slot keeps on a shrink retry (as evidence/tasks.ts). */
const SHRINK = 0.6;

function charsPerToken(slot: SlotSpec): number {
  return slot.provider === "groq" ? 3.5 : 4;
}

export type ToolWriterTask = StructuredTask<ToolDraft, UnitSet> & { readonly toolKind: ToolKind };

export function toolWriterTask(args: {
  kind: ToolKind;
  /** Document order (spread) for single-document tools; rank order (search) for the others. */
  order: "spread" | "rank";
  passages: readonly EvidencePassage[];
  instruction: string | null;
  count: number | null;
}): ToolWriterTask {
  return {
    role: "writer",
    toolKind: args.kind,
    build(slot: SlotSpec, level: SchemaLevel, shrink: boolean) {
      const budget = Math.floor(slot.evidenceTokens * (shrink ? SHRINK : 1));
      const cpt = charsPerToken(slot);
      const chosen =
        args.order === "spread"
          ? spreadWithin(args.passages, budget, cpt)
          : selectPassages(args.passages, budget, cpt);
      const set = buildUnits(chosen);
      if (set.units.length === 0) return null;
      const b = buildToolPrompt({
        kind: args.kind,
        set,
        level,
        maxEnumIds: slot.maxEnumIds,
        charsPerToken: cpt,
        instruction: args.instruction,
        count: args.count,
      });
      if (b.inputTokensEstimate > slot.maxInputTokens) return null;
      return {
        instructions: b.instructions,
        prompt: b.prompt,
        schema: b.schema,
        schemaName: b.schemaName,
        inputTokensEstimate: b.inputTokensEstimate,
        context: set,
      };
    },
    parse: (raw) => parseDraft(args.kind, raw),
  };
}
