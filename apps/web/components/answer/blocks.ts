import type { Segment } from "@sourcelens/shared";

/** One statement of an answer, ready to render: its text without any list marker. */
export interface BlockItem {
  /** Position of the segment in `Answer.segments`; stable, so it doubles as a React key. */
  index: number;
  segment: Segment;
  text: string;
}

/** Statements grouped the way they read: sentences flow in paragraphs, list items in lists. */
export type AnswerBlock =
  | { kind: "paragraph"; id: string; items: BlockItem[] }
  | { kind: "list"; id: string; ordered: boolean; start: number; items: BlockItem[] };

const BULLET = /^\s*[-*+•]\s+/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+/;
const BREAK_BEFORE = /^\s*\n\s*\n/;
const BREAK_AFTER = /\n\s*\n\s*$/;

/**
 * Groups an answer's statements into paragraphs and lists. Consecutive sentences share a
 * paragraph until a statement starts or ends with a blank line; statements that begin with a
 * list marker ("- ", "1. ") form a list. Each statement keeps its own citations, so the
 * numerals stay attached to the sentence they support. No text is added or reworded.
 */
export function answerBlocks(segments: readonly Segment[]): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  let openParagraph: Extract<AnswerBlock, { kind: "paragraph" }> | null = null;

  segments.forEach((segment, index) => {
    const raw = segment.text;
    const bullet = BULLET.exec(raw);
    const numbered = bullet ? null : NUMBERED.exec(raw);
    const marker = bullet ?? numbered;

    if (marker) {
      openParagraph = null;
      const ordered = numbered !== null;
      const item: BlockItem = { index, segment, text: raw.slice(marker[0].length).trim() };
      if (item.text.length === 0) return;
      const last = blocks.at(-1);
      if (last?.kind === "list" && last.ordered === ordered && !BREAK_BEFORE.test(raw)) {
        last.items.push(item);
      } else {
        blocks.push({
          kind: "list",
          id: `list-${index}`,
          ordered,
          start: numbered ? Number(numbered[1]) : 1,
          items: [item],
        });
      }
      return;
    }

    const item: BlockItem = { index, segment, text: raw.trim() };
    if (item.text.length === 0) return;
    let paragraph = openParagraph;
    if (!paragraph || BREAK_BEFORE.test(raw)) {
      paragraph = { kind: "paragraph", id: `paragraph-${index}`, items: [] };
      blocks.push(paragraph);
    }
    paragraph.items.push(item);
    openParagraph = BREAK_AFTER.test(raw) ? null : paragraph;
  });

  return blocks;
}
