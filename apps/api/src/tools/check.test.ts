import { describe, expect, it } from "vitest";
import type { Passage } from "../answer/types.js";
import type { WriterSentence } from "../evidence/types.js";
import { buildUnits } from "../evidence/units.js";
import type { SlotSpec } from "../llm/types.js";
import {
  applyJudgement,
  buildOutput,
  checkDraft,
  citedChunkIds,
  flatten,
  labelFormatOk,
  labelNumbersOk,
  resolveTitle,
  toolCaps,
} from "./check.js";
import { judgeBatches } from "./run.js";
import type { ToolDraft } from "./types.js";

function passage(k: number, content: string, headingPath: string[]): Passage {
  return {
    chunkId: `00000000-0000-4000-8000-00000000000${k}`,
    documentId: "22222222-2222-4222-8222-222222222222",
    versionId: "33333333-3333-4333-8333-333333333333",
    versionNo: 2,
    documentTitle: "Supplier Agreement",
    kind: "prose",
    content,
    context: `Supplier Agreement (v2) > ${headingPath.join(" > ")} > p. ${k}`,
    headingPath,
    pageNo: k,
    pageEnd: k,
    ordinal: k,
    layout: [{ s: 0, e: content.length, p: k, x: 10, y: 10 * k, w: 80, h: 2 }],
    tokenCount: Math.ceil(content.length / 4),
    tableConfidence: null,
    score: 0,
  };
}

const P = [
  passage(
    1,
    "The annual fee is 1.25% of assets under management. Fees are charged quarterly in arrears.",
    ["Fees"],
  ),
  passage(
    2,
    "Either party may end the agreement with 30 days notice in writing. Notice must be sent by post.",
    ["Notice", "Section 4"],
  ),
  passage(3, "The supplier's liability is capped at the fees paid in the prior twelve months.", [
    "Liability",
  ]),
];
const SET = buildUnits(P);
const FRESH = new Map(P.map((p) => [p.chunkId, p]));
const RECTS = (p: { pageNo: number }, _s: number, _e: number) => [
  { page: p.pageNo, x: 1, y: 2, w: 3, h: 4 },
];

const s = (cite: string, quote: string, text = quote): WriterSentence => ({
  cite: [cite],
  quote,
  text,
});
const FEE = s("P1.1", "The annual fee is 1.25% of assets under management.");
const ARREARS = s("P1.2", "Fees are charged quarterly in arrears.");
const NOTICE = s("P2.1", "Either party may end the agreement with 30 days notice in writing.");
const POST = s("P2.2", "Notice must be sent by post.");
const CAP = s(
  "P3.1",
  "The supplier's liability is capped at the fees paid in the prior twelve months.",
);

describe("labels", () => {
  it("accepts short plain text and refuses Markdown, links, markers and long labels", () => {
    expect(labelFormatOk("Fees and charges")).toBe(true);
    expect(labelFormatOk("What is the annual fee?")).toBe(true);
    expect(labelFormatOk("")).toBe(false);
    expect(labelFormatOk("x".repeat(161))).toBe(false);
    expect(labelFormatOk("**Fees**")).toBe(false);
    expect(labelFormatOk("# Fees")).toBe(false);
    expect(labelFormatOk("- Fees")).toBe(false);
    expect(labelFormatOk("Fees `code`")).toBe(false);
    expect(labelFormatOk("See https://example.com")).toBe(false);
    expect(labelFormatOk("Fees\nand more")).toBe(false);
    expect(labelFormatOk("Fees [1]")).toBe(false);
    expect(labelFormatOk("Read P1.2 first")).toBe(false);
  });

  it("needs every number of a label in the units its own item cites", () => {
    const set = SET;
    const fee =
      checkDraft(
        { kind: "summary", title: null, items: [{ label: null, sentences: [FEE] }] },
        set,
        { strictQuotes: false, caps: toolCaps("summary", null) },
      ).items[0]?.sentences ?? [];
    expect(labelNumbersOk("The 1.25% fee", fee, set)).toBe(true);
    expect(labelNumbersOk("The 2% fee", fee, set)).toBe(false);
    expect(labelNumbersOk("Fees", fee, set)).toBe(true);
    const notice =
      checkDraft(
        { kind: "summary", title: null, items: [{ label: null, sentences: [NOTICE] }] },
        set,
        { strictQuotes: false, caps: toolCaps("summary", null) },
      ).items[0]?.sentences ?? [];
    // A number from the cited chunk's heading path counts, as for sentences.
    expect(labelNumbersOk("Section 4: ending the agreement", notice, set)).toBe(true);
    expect(labelNumbersOk("Ending after 30 days", notice, set)).toBe(true);
    expect(labelNumbersOk("Ending after 30 days", fee, set)).toBe(false);
  });
});

describe("checkDraft", () => {
  it("drops failing sentences and cards, and applies the per-item and item caps", () => {
    const draft: ToolDraft = {
      kind: "flashcards",
      title: null,
      items: [
        { label: "What is the annual fee?", sentences: [FEE] },
        // A number in the front that no cited unit states: the card is dropped.
        { label: "What is the 2% rule?", sentences: [ARREARS] },
        // Three backs: the third is over the 2-sentence cap.
        { label: "How is the agreement ended?", sentences: [NOTICE, POST, ARREARS] },
        // Over the requested count of 2 cards.
        { label: "What is the liability cap?", sentences: [CAP] },
      ],
    };
    const r = checkDraft(draft, SET, { strictQuotes: false, caps: toolCaps("flashcards", 2) });
    expect(r.items.map((i) => i.label)).toEqual([
      "What is the annual fee?",
      "How is the agreement ended?",
    ]);
    expect(r.items[1]?.sentences).toHaveLength(2);
    expect(r.drafted).toBe(6);
    expect(r.removed).toBe(3);
  });

  it("removes a sentence that fails Layer 1 (a figure its unit does not state)", () => {
    const wrong = s(
      "P1.1",
      "The annual fee is 1.25% of assets under management.",
      "The fee is 2.5%.",
    );
    const r = checkDraft(
      { kind: "writer", title: null, items: [{ label: null, sentences: [wrong, ARREARS] }] },
      SET,
      { strictQuotes: false, caps: toolCaps("writer", null) },
    );
    expect(flatten(r.items).map((x) => x.text)).toEqual([ARREARS.text]);
    expect(r.removed).toBe(1);
  });

  it("strict quotes for free writers: an unmatched quote drops the sentence", () => {
    const unmatched = s("P1.2", "charged every month in advance by the bank", ARREARS.text);
    const draft: ToolDraft = {
      kind: "writer",
      title: null,
      items: [{ label: null, sentences: [unmatched] }],
    };
    const caps = toolCaps("writer", null);
    expect(flatten(checkDraft(draft, SET, { strictQuotes: false, caps }).items)).toHaveLength(1);
    expect(flatten(checkDraft(draft, SET, { strictQuotes: true, caps }).items)).toHaveLength(0);
  });

  it("a summary heading that fails becomes null; the section stays", () => {
    const r = checkDraft(
      {
        kind: "summary",
        title: null,
        items: [
          { label: "**Fees**", sentences: [FEE] },
          { label: "Notice", sentences: [NOTICE] },
        ],
      },
      SET,
      { strictQuotes: false, caps: toolCaps("summary", null) },
    );
    expect(r.items.map((i) => i.label)).toEqual([null, "Notice"]);
    expect(r.removed).toBe(0);
  });

  it("caps the sentences of the whole output", () => {
    const many = Array.from({ length: 6 }, () => FEE);
    const r = checkDraft(
      {
        kind: "summary",
        title: null,
        items: [1, 2, 3].map(() => ({ label: null, sentences: many })),
      },
      SET,
      { strictQuotes: false, caps: toolCaps("summary", null) },
    );
    expect(flatten(r.items)).toHaveLength(16);
    expect(r.removed).toBe(2);
  });
});

describe("applyJudgement and buildOutput", () => {
  const caps = toolCaps("slides", 3);
  const checked = checkDraft(
    {
      kind: "slides",
      title: "Supplier terms",
      items: [
        { label: "Fees", sentences: [FEE, ARREARS] },
        { label: "Notice of 30 days", sentences: [NOTICE, POST] },
        { label: "Liability", sentences: [CAP, FEE] },
      ],
    },
    SET,
    { strictQuotes: false, caps },
  );

  it("keeps supported sentences, drops emptied items and items whose label lost its number", () => {
    // FEE, ARREARS | NOTICE (unsupported), POST | CAP (unsupported), FEE (unsupported)
    const supported = [true, true, false, true, false, false];
    const judged = applyJudgement(checked.items, supported, SET, caps);
    // "Notice of 30 days" no longer has a cited unit stating 30: the slide is dropped.
    expect(judged.items.map((i) => i.label)).toEqual(["Fees"]);
    expect(judged.removed).toBe(4);
  });

  it("numbers citations from 1 across the result, one per distinct span, from database text", () => {
    const supported = checked.items.flatMap((i) => i.sentences.map(() => true));
    const judged = applyJudgement(checked.items, supported, SET, caps);
    const ids = citedChunkIds(judged.items, SET);
    expect(ids.sort()).toEqual(P.map((p) => p.chunkId).sort());
    const built = buildOutput({
      kind: "slides",
      title: "Supplier terms",
      fallbackTitle: "Supplier Agreement",
      items: judged.items,
      set: SET,
      fresh: FRESH,
      rects: RECTS,
    });
    expect(built.dropped).toBe(0);
    const out = built.output;
    if (out?.kind !== "slides") throw new Error("expected slides");
    expect(out.title).toBe("Supplier terms");
    const all = out.slides.flatMap((sl) => sl.bullets.flatMap((b) => b.citations));
    const ns = all.map((c) => c.n);
    // FEE appears twice (slides 1 and 3) and keeps its number.
    expect(ns).toEqual([1, 2, 3, 4, 5, 1]);
    for (const c of all) {
      const p = FRESH.get(c.chunkId);
      expect(p?.content.slice(c.start, c.end)).toBe(c.quote);
      expect(c.documentTitle).toBe("Supplier Agreement");
      expect(c.versionNo).toBe(2);
    }
  });

  it("drops a sentence whose chunk has no fresh row (no citation, no sentence)", () => {
    const supported = checked.items.flatMap((i) => i.sentences.map(() => true));
    const judged = applyJudgement(checked.items, supported, SET, caps);
    const fresh = new Map(FRESH);
    fresh.delete(P[2]?.chunkId as string);
    const built = buildOutput({
      kind: "slides",
      title: null,
      fallbackTitle: "Supplier Agreement",
      items: judged.items,
      set: SET,
      fresh,
      rects: RECTS,
    });
    expect(built.dropped).toBe(1);
    if (built.output?.kind !== "slides") throw new Error("expected slides");
    expect(built.output.title).toBe("Supplier Agreement");
    expect(built.output.slides.map((sl) => sl.bullets.length)).toEqual([2, 2, 1]);
  });

  it("replaces a title that fails the checks with the fallback", () => {
    const items = checked.items;
    expect(resolveTitle("Terms for 2031", items, SET, "Supplier Agreement")).toBe(
      "Supplier Agreement",
    );
    expect(resolveTitle("A 1.25% fee", items, SET, "x")).toBe("A 1.25% fee");
    expect(resolveTitle(null, items, SET, "y".repeat(200))).toHaveLength(160);
  });
});

describe("judgeBatches", () => {
  const sentences = checkDraft(
    {
      kind: "writer",
      title: null,
      items: [{ label: null, sentences: [FEE, ARREARS, NOTICE, POST] }],
    },
    SET,
    { strictQuotes: false, caps: toolCaps("writer", null) },
  ).items.flatMap((i) => i.sentences);
  const slot = (maxInputTokens: number) => ({ provider: "openrouter", maxInputTokens }) as SlotSpec;

  it("one call when the judge slot can take every sentence", () => {
    expect(judgeBatches(sentences, SET, "Summarise.", slot(8_000))).toHaveLength(1);
    expect(judgeBatches(sentences, SET, "Summarise.", undefined)).toHaveLength(1);
  });

  it("two halves only when the judge slot's input limit requires it", () => {
    const batches = judgeBatches(sentences, SET, "Summarise.", slot(300));
    expect(batches.map((b) => b.length)).toEqual([2, 2]);
  });
});
