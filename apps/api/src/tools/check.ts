// Checks and assembly of a tool's output (invariants 6 and 7). Every sentence goes through Layer 1
// with the answer path's options; labels (headings, titles, card fronts) must be short plain text
// and every number in a label must appear in the units its own item cites. After the judge, only
// `supported` sentences stay, items left with no sentence are dropped, and the output is built
// with citations resolved from fresh database rows, numbered from 1 across the whole result.
import {
  type CitedStatement,
  TOOL_LIMITS,
  type ToolKind,
  type ToolOutput,
} from "@sourcelens/shared";
import { type CitationBook, citeSentence, newCitationBook } from "../answer/nodes.js";
import type { Passage } from "../answer/types.js";
import { checkSentence, formatOk, numbersOk } from "../evidence/layer1.js";
import type { CheckedSentence, UnitSet } from "../evidence/types.js";
import type { CheckedItem, ToolCaps, ToolDeps, ToolDraft } from "./types.js";

/** Longest label shown (the shared Label schema). */
export const LABEL_MAX_CHARS = 160;
/** The title of a research report whose own title failed the checks. */
export const FALLBACK_RESEARCH_TITLE = "Research report";

const MARKDOWN = /`|\*\*|__|~~|^\s*(?:#{1,6}\s|>|[-*+]\s)/u;

/**
 * Bullets per slide: 2 to 4, fewer for long decks so the whole deck (about 24 bullets) fits the
 * writer slot's output cap (2,500 tokens on the paid writers).
 */
export function slideBullets(count: number): number {
  return Math.max(2, Math.min(4, Math.floor(24 / Math.max(1, count))));
}

/** Sentences per flashcard back: 1 or 2, only 1 past 10 cards (the same output cap). */
export function cardBackSentences(count: number): number {
  return count <= 10 ? 2 : 1;
}

export function toolCaps(kind: ToolKind, count: number | null): ToolCaps {
  switch (kind) {
    case "summary":
      return {
        maxItems: 5,
        maxSentencesPerItem: 16,
        maxSentences: 16,
        labelRequired: false,
        labelOptional: true,
      };
    case "flashcards": {
      const n = count ?? TOOL_LIMITS.flashcards.default;
      const per = cardBackSentences(n);
      return {
        maxItems: n,
        maxSentencesPerItem: per,
        maxSentences: per * n,
        labelRequired: true,
        labelOptional: false,
      };
    }
    case "slides": {
      const n = count ?? TOOL_LIMITS.slides.default;
      const per = slideBullets(n);
      return {
        maxItems: n,
        maxSentencesPerItem: per,
        maxSentences: per * n,
        labelRequired: true,
        labelOptional: false,
      };
    }
    case "writer":
      return {
        maxItems: 6,
        maxSentencesPerItem: 4,
        maxSentences: 16,
        labelRequired: false,
        labelOptional: false,
      };
    case "research":
      return {
        maxItems: 6,
        maxSentencesPerItem: 4,
        maxSentences: 18,
        labelRequired: true,
        labelOptional: false,
      };
  }
}

/**
 * Format check for a label: 1 to 160 characters on one line, the sentence format check (no
 * markers, URLs, unit labels, links, HTML or bidirectional controls) and no Markdown.
 */
export function labelFormatOk(label: string): boolean {
  const t = label.trim();
  if (t.length < 1 || t.length > LABEL_MAX_CHARS) return false;
  if (/[\r\n]/u.test(t)) return false;
  if (MARKDOWN.test(t)) return false;
  return formatOk(t);
}

/** Every number of the label appears in the units its sentences cite (or their headings). */
export function labelNumbersOk(
  label: string,
  sentences: readonly CheckedSentence[],
  set: UnitSet,
): boolean {
  const ids = [...new Set(sentences.flatMap((s) => s.cite))];
  return numbersOk(label, ids, set);
}

function labelOk(label: string, sentences: readonly CheckedSentence[], set: UnitSet): boolean {
  return labelFormatOk(label) && labelNumbersOk(label, sentences, set);
}

/**
 * Resolves an item's label against its sentences: the label when it passes; otherwise null for
 * an optional label (a summary heading) and `undefined` (drop the item) for a required one.
 */
function resolveLabel(
  label: string | null,
  sentences: readonly CheckedSentence[],
  set: UnitSet,
  caps: ToolCaps,
): string | null | undefined {
  if (caps.labelRequired) {
    return label !== null && labelOk(label, sentences, set) ? label.trim() : undefined;
  }
  if (caps.labelOptional)
    return label !== null && labelOk(label, sentences, set) ? label.trim() : null;
  return null;
}

export interface DraftCheck {
  items: CheckedItem[];
  /** Sentences the writer drafted. */
  drafted: number;
  /** Sentences removed by Layer 1, the caps and the label checks. */
  removed: number;
}

/**
 * Layer 1 over a tool draft, item by item: each sentence through checkSentence, at most
 * `maxSentencesPerItem` kept per item and `maxSentences` in all; then the item's label. An item
 * whose required label fails, or with no sentence left, is dropped. Extras count as removed.
 */
export function checkDraft(
  draft: ToolDraft,
  set: UnitSet,
  opts: { strictQuotes: boolean; caps: ToolCaps },
): DraftCheck {
  const { caps } = opts;
  const items: CheckedItem[] = [];
  let drafted = 0;
  let removed = 0;
  let total = 0;
  for (const item of draft.items) {
    drafted += item.sentences.length;
    if (items.length >= caps.maxItems) {
      removed += item.sentences.length;
      continue;
    }
    let kept: CheckedSentence[] = [];
    for (const s of item.sentences) {
      const r = checkSentence(s, set, { strictQuotes: opts.strictQuotes });
      if (typeof r === "string" || kept.length >= caps.maxSentencesPerItem) removed++;
      else kept.push(r);
    }
    if (kept.length === 0) continue;
    const label = resolveLabel(item.label, kept, set, caps);
    if (label === undefined) {
      removed += kept.length;
      continue;
    }
    const room = caps.maxSentences - total;
    if (kept.length > room) {
      removed += kept.length - Math.max(0, room);
      kept = kept.slice(0, Math.max(0, room));
    }
    if (kept.length === 0) continue;
    items.push({ label, sentences: kept });
    total += kept.length;
  }
  return { items, drafted, removed };
}

/** The sentences of checked items, in order: what the judge sees, numbered from 1. */
export function flatten(items: readonly CheckedItem[]): CheckedSentence[] {
  return items.flatMap((i) => i.sentences);
}

/**
 * Keeps the sentences the judge labelled `supported` (`supported[k]` for the k-th sentence of
 * `flatten(items)`). Labels are checked again against the sentences left: an optional label
 * becomes null, an item with a required label is dropped, and so is an item left empty.
 */
export function applyJudgement(
  items: readonly CheckedItem[],
  supported: readonly boolean[],
  set: UnitSet,
  caps: ToolCaps,
): { items: CheckedItem[]; removed: number } {
  const out: CheckedItem[] = [];
  let removed = 0;
  let k = 0;
  for (const item of items) {
    const kept = item.sentences.filter((_, i) => supported[k + i] === true);
    k += item.sentences.length;
    removed += item.sentences.length - kept.length;
    if (kept.length === 0) continue;
    const label = resolveLabel(item.label, kept, set, caps);
    if (label === undefined) {
      removed += kept.length;
      continue;
    }
    out.push({ label, sentences: kept });
  }
  return { items: out, removed };
}

/** Chunk ids every kept sentence cites (Layer 3 rechecks them; citations are built from them). */
export function citedChunkIds(items: readonly CheckedItem[], set: UnitSet): string[] {
  const ids = new Set<string>();
  for (const s of flatten(items)) {
    for (const label of s.cite) {
      const entry = set.idMap.get(label);
      if (entry) ids.add(entry.chunkId);
    }
  }
  return [...ids];
}

/** A deck or report title: the writer's when it passes the label checks against every kept unit. */
export function resolveTitle(
  title: string | null,
  items: readonly CheckedItem[],
  set: UnitSet,
  fallback: string,
): string {
  if (title !== null && labelOk(title, flatten(items), set)) return title.trim();
  const f = fallback.replace(/\s+/gu, " ").trim();
  if (f.length === 0) return FALLBACK_RESEARCH_TITLE;
  return f.length <= LABEL_MAX_CHARS ? f : `${f.slice(0, LABEL_MAX_CHARS - 1).trimEnd()}…`;
}

/**
 * Builds the shared output. Each sentence's citations are resolved from `fresh` database rows
 * through the answer path's citeSentence (invariant 7); a sentence that resolves to no citation
 * is dropped (no citation, no sentence), and so is an item left empty. `dropped` counts those.
 */
export function buildOutput(args: {
  kind: ToolKind;
  title: string | null;
  fallbackTitle: string;
  items: readonly CheckedItem[];
  set: UnitSet;
  fresh: ReadonlyMap<string, Passage>;
  rects: ToolDeps["rects"];
}): { output: ToolOutput | null; dropped: number; book: CitationBook } {
  const book = newCitationBook();
  let dropped = 0;
  const built: Array<{ label: string | null; statements: CitedStatement[] }> = [];
  for (const item of args.items) {
    const statements: CitedStatement[] = [];
    for (const s of item.sentences) {
      const ns = citeSentence(s, args.set, args.fresh, book, args.rects);
      const citations = ns.flatMap((n) => {
        const c = book.citations[n - 1];
        return c ? [c] : [];
      });
      if (citations.length === 0) dropped++;
      else statements.push({ text: s.text, citations });
    }
    if (statements.length > 0) built.push({ label: item.label, statements });
  }
  if (built.length === 0) return { output: null, dropped, book };

  const labelled = built.flatMap((b) => (b.label === null ? [] : [{ ...b, label: b.label }]));
  const title = () => resolveTitle(args.title, args.items, args.set, args.fallbackTitle);
  let output: ToolOutput;
  switch (args.kind) {
    case "summary":
      output = {
        kind: "summary",
        sections: built.map((b) => ({ heading: b.label, statements: b.statements })),
      };
      break;
    case "flashcards":
      output = {
        kind: "flashcards",
        cards: labelled.map((b) => ({ front: b.label, back: b.statements })),
      };
      break;
    case "slides":
      output = {
        kind: "slides",
        title: title(),
        slides: labelled.map((b) => ({ title: b.label, bullets: b.statements })),
      };
      break;
    case "writer":
      output = { kind: "writer", paragraphs: built.map((b) => b.statements) };
      break;
    case "research":
      output = {
        kind: "research",
        title: title(),
        sections: labelled.map((b) => ({ heading: b.label, statements: b.statements })),
      };
      break;
  }
  return { output, dropped, book };
}
