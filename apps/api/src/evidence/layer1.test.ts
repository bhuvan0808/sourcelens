import { describe, expect, it } from "vitest";
import { checkSentence, formatOk, matchQuote, runLayer1 } from "./layer1.js";
import type { CheckedSentence, EvidencePassage, UnitSet, WriterSentence } from "./types.js";
import { buildUnits } from "./units.js";

function passage(content: string, over: Partial<EvidencePassage> = {}): EvidencePassage {
  return {
    chunkId: "11111111-1111-4111-8111-111111111111",
    documentId: "22222222-2222-4222-8222-222222222222",
    versionId: "33333333-3333-4333-8333-333333333333",
    versionNo: 1,
    documentTitle: "Annual Report 2025",
    kind: "prose",
    content,
    context: "Annual Report 2025 (v1) > Fees > p. 14",
    headingPath: ["Fees"],
    pageNo: 14,
    layout: [],
    ...over,
  };
}

const PROSE =
  "The annual fee is 1.25% of assets under management. Fees are charged quarterly in arrears. " +
  "The minimum investment is 1,200 dollars for new accounts. Withdrawals take 15 days to settle.";
const TABLE = "Plan: Basic; Fee: 5%; Minimum: 1,000\nPlan: Premium; Fee: 2.5%; Minimum: 10,000";

function set(): UnitSet {
  return buildUnits([
    passage(PROSE),
    passage(TABLE, { kind: "table_rows", chunkId: "44444444-4444-4444-8444-444444444444" }),
  ]);
}

const paid = { strictQuotes: false };
const free = { strictQuotes: true };

function s(cite: string[], quote: string, text: string): WriterSentence {
  return { cite, quote, text };
}

function kept(r: CheckedSentence | string): CheckedSentence {
  if (typeof r === "string") throw new Error(`dropped: ${r}`);
  return r;
}

function quoted(st: UnitSet, r: CheckedSentence): string {
  const p = st.passages[r.passage];
  return p ? p.content.slice(r.match.start, r.match.end) : "";
}

describe("Layer 1: format", () => {
  it.each([
    ["", false],
    ["   ", false],
    ["x".repeat(401), false],
    ["The fee is 1.25% [1].", false],
    ["See https://example.com for fees.", false],
    ["See www.example.com for fees.", false],
    ["As P1.2 says, the fee is 1.25%.", false],
    ["As P1 says, the fee applies.", false],
    ["Read [the terms](terms.html) first.", false],
    ["An image ![x](y.png) here.", false],
    ["A <b>bold</b> claim.", false],
    ["The annual fee is 1.25% of assets.", true],
  ])("%j -> %s", (text, ok) => {
    expect(formatOk(text)).toBe(ok);
  });

  it("drops a badly formatted sentence with reason format", () => {
    expect(checkSentence(s(["P1.1"], "", "See https://x.y"), set(), paid)).toBe("format");
  });
});

describe("Layer 1: IDs", () => {
  it("drops IDs outside the map", () => {
    expect(checkSentence(s(["P9.1"], "", "The annual fee applies."), set(), paid)).toBe(
      "bad_citation",
    );
    expect(checkSentence(s(["P1.1", "P1.99"], "", "The annual fee applies."), set(), paid)).toBe(
      "bad_citation",
    );
    expect(checkSentence(s(["P1"], "", "The annual fee applies."), set(), paid)).toBe(
      "bad_citation",
    );
  });

  it("drops an uncited sentence (no citation, no sentence)", () => {
    expect(checkSentence(s([], "", "Fees are charged in arrears."), set(), paid)).toBe(
      "bad_citation",
    );
  });

  it("drops more than 3 distinct IDs, but deduplicates first", () => {
    expect(checkSentence(s(["P1.1", "P1.2", "P1.3", "P1.4"], "", "Fees apply."), set(), paid)).toBe(
      "bad_citation",
    );
    const r = kept(
      checkSentence(
        s(["P1.2", "P1.2", "P1.2", "P1.2"], "", "Fees are charged in arrears."),
        set(),
        paid,
      ),
    );
    expect(r.cite).toEqual(["P1.2"]);
  });
});

describe("Layer 1: quote cascade", () => {
  it("exact match returns offsets into the passage content", () => {
    const st = set();
    const r = kept(
      checkSentence(
        s(["P1.1"], "annual fee is 1.25% of assets", "The annual fee is 1.25% of assets."),
        st,
        paid,
      ),
    );
    expect(r.match.matchKind).toBe("exact");
    expect(quoted(st, r)).toBe("annual fee is 1.25% of assets");
    expect(r.match.start).toBe(PROSE.indexOf("annual fee"));
  });

  it("a fabricated quote falls back to the whole unit for a paid writer", () => {
    const st = set();
    const r = kept(
      checkSentence(
        s(["P1.2"], "fees are waived for all premium members", "Fees are charged quarterly."),
        st,
        paid,
      ),
    );
    expect(r.match.matchKind).toBe("unit");
    expect(quoted(st, r)).toBe("Fees are charged quarterly in arrears.");
  });

  it("a fabricated quote drops the sentence for a free writer", () => {
    expect(
      checkSentence(
        s(["P1.2"], "fees are waived for all premium members", "Fees are charged quarterly."),
        set(),
        free,
      ),
    ).toBe("quote_unmatched");
  });

  it("an empty or too short quote: unit for paid, dropped for free", () => {
    const st = set();
    expect(
      kept(checkSentence(s(["P1.2"], "", "Fees are charged quarterly."), st, paid)).match.matchKind,
    ).toBe("unit");
    expect(checkSentence(s(["P1.2"], "", "Fees are charged quarterly."), st, free)).toBe(
      "quote_unmatched",
    );
    expect(checkSentence(s(["P1.2"], "in arrears", "Fees are charged in arrears."), st, free)).toBe(
      "quote_unmatched",
    );
    expect(
      checkSentence(s(["P1.2"], "quarterlyinarrears", "Fees are charged in arrears."), st, free),
    ).toBe("quote_unmatched");
  });

  it("a near-miss quote (typos) matches fuzzily", () => {
    const st = set();
    const r = kept(
      checkSentence(
        s(["P1.2"], "Fees are chargd quartely in arears", "Fees are charged quarterly in arrears."),
        st,
        free,
      ),
    );
    expect(r.match.matchKind).toBe("fuzzy");
    expect(quoted(st, r)).toContain("charged quarterly in arrears");
  });

  it("a near-miss quote with a changed number fails the number lock", () => {
    const st = set();
    expect(
      matchQuote("The annual fee is 1.35% of assets under management", ["P1.1"], st),
    ).toBeNull();
    expect(
      checkSentence(
        s(
          ["P1.1"],
          "The annual fee is 1.35% of assets under management",
          "The annual fee is 1.25% of assets.",
        ),
        st,
        free,
      ),
    ).toBe("quote_unmatched");
  });

  it("a near-miss too far from the text does not match", () => {
    expect(
      matchQuote("The yearly charge equals one percent of holdings", ["P1.1"], set()),
    ).toBeNull();
  });

  it("a quote across two cited units of one chunk matches on the span", () => {
    const st = set();
    const r = kept(
      checkSentence(
        s(
          ["P1.1", "P1.2"],
          "assets under management. Fees are charged quarterly",
          "The annual fee is 1.25% of assets and fees are charged quarterly.",
        ),
        st,
        free,
      ),
    );
    expect(r.match.matchKind).toBe("exact");
    expect(quoted(st, r)).toBe("assets under management. Fees are charged quarterly");
  });

  it("a quote across units does not match when only one unit is cited", () => {
    expect(
      matchQuote("assets under management. Fees are charged quarterly", ["P1.1"], set()),
    ).toBeNull();
  });

  it("matches an ellipsis quote part by part, in order", () => {
    const st = set();
    const m = matchQuote("The annual fee is 1.25%... of assets under management", ["P1.1"], st);
    expect(m?.match.matchKind).toBe("exact");
    expect(st.passages[0]?.content.slice(m?.match.start, m?.match.end)).toBe(
      "The annual fee is 1.25% of assets under management",
    );
    const m2 = matchQuote("The annual fee is \u2026 assets under management", ["P1.1"], st);
    expect(m2?.match.matchKind).toBe("exact");
  });

  it("rejects an ellipsis quote whose parts are out of order", () => {
    expect(matchQuote("assets under management ... The annual fee is", ["P1.1"], set())).toBeNull();
  });

  it("rejects an ellipsis quote whose gap is over 200 characters", () => {
    const long = `Start of the clause here. ${"filler words ".repeat(20)}end of the clause here.`;
    const st = buildUnits([passage(long)]);
    const ids = st.units.map((u) => u.id).slice(0, 3);
    expect(matchQuote("Start of the clause ... end of the clause here", ids, st)).toBeNull();
  });

  it("matches straight quotes and hyphens against curly quotes and dashes", () => {
    const content = "The adviser said \u201Cno exit fee\u201D applies \u2014 except in year one.";
    const st = buildUnits([passage(content)]);
    const m = matchQuote('said "no exit fee" applies - except in year one', ["P1.1"], st);
    expect(m?.match.matchKind).toBe("exact");
    expect(content.slice(m?.match.start, m?.match.end)).toBe(
      "said \u201Cno exit fee\u201D applies \u2014 except in year one",
    );
  });

  it("matches curly quotes in the quote against straight quotes in the text", () => {
    const content = 'The adviser said "no exit fee" applies - except in year one.';
    const st = buildUnits([passage(content)]);
    const m = matchQuote("said \u201Cno exit fee\u201D applies \u2013 except", ["P1.1"], st);
    expect(m?.match.matchKind).toBe("exact");
  });

  it("matches across ligatures in the stored text", () => {
    const content = "The \uFB01nancial statements were \uFB02agged for review by the auditor.";
    const st = buildUnits([passage(content)]);
    const m = matchQuote("financial statements were flagged for review", ["P1.1"], st);
    expect(m?.match.matchKind).toBe("exact");
    expect(content.slice(m?.match.start, m?.match.end)).toBe(
      "\uFB01nancial statements were \uFB02agged for review",
    );
  });

  it("matches across zero-width characters and soft hyphens", () => {
    const content =
      "Pay\u00ADments are pro\u200Bcessed within five busi\u00ADness days of request.";
    const st = buildUnits([passage(content)]);
    const m = matchQuote("Payments are processed within five business days", ["P1.1"], st);
    expect(m?.match.matchKind).toBe("exact");
    expect(content.slice(m?.match.start, m?.match.end)).toBe(
      "Pay\u00ADments are pro\u200Bcessed within five busi\u00ADness days",
    );
  });

  it("matches a quote copied with a hyphenated line break", () => {
    const content = "Portfolio management is reviewed by the board every year.";
    const st = buildUnits([passage(content)]);
    const m = matchQuote("Portfolio manage-\nment is reviewed by the board", ["P1.1"], st);
    expect(m?.match.matchKind).toBe("exact");
    expect(content.slice(m?.match.start, m?.match.end)).toBe(
      "Portfolio management is reviewed by the board",
    );
  });

  it("does not match a quote inside a longer number ('5 days' is not in '15 days')", () => {
    const st = set();
    const m = matchQuote("Withdrawals take 5 days to settle", ["P1.4"], st);
    expect(m?.match.matchKind).not.toBe("exact");
  });

  it("matches a table row quote", () => {
    const st = set();
    const r = kept(
      checkSentence(
        s(["P2.2"], "Plan: Premium; Fee: 2.5%", "The Premium plan fee is 2.5%."),
        st,
        free,
      ),
    );
    expect(r.match.matchKind).toBe("exact");
    expect(r.passage).toBe(1);
  });
});

describe("Layer 1: numeric guard", () => {
  it("drops 1,250 where the cited unit says 1,200", () => {
    expect(
      checkSentence(s(["P1.3"], "", "The minimum investment is 1,250 dollars."), set(), paid),
    ).toBe("number_mismatch");
    expect(
      kept(checkSentence(s(["P1.3"], "", "The minimum investment is 1,200 dollars."), set(), paid))
        .cite,
    ).toEqual(["P1.3"]);
  });

  it("drops 50% where the cited row says 5%", () => {
    expect(checkSentence(s(["P2.1"], "", "The Basic plan fee is 50%."), set(), paid)).toBe(
      "number_mismatch",
    );
    expect(
      kept(checkSentence(s(["P2.1"], "", "The Basic plan fee is 5%."), set(), paid)).cite,
    ).toEqual(["P2.1"]);
  });

  it("does not let a number from another, uncited unit count", () => {
    expect(
      checkSentence(s(["P1.2"], "", "Fees of 1.25% are charged quarterly."), set(), paid),
    ).toBe("number_mismatch");
  });

  it("accepts numbers from the cited chunk's heading path", () => {
    const st = buildUnits([
      passage("Fees are charged quarterly in arrears.", { headingPath: ["Section 7 Fees"] }),
    ]);
    expect(
      kept(checkSentence(s(["P1.1"], "", "Section 7 says fees are charged quarterly."), st, paid))
        .cite,
    ).toEqual(["P1.1"]);
  });

  it("accepts a number word for a digit in the source", () => {
    expect(
      kept(checkSentence(s(["P1.4"], "", "Withdrawals take fifteen days to settle."), set(), paid))
        .cite,
    ).toEqual(["P1.4"]);
  });
});

describe("runLayer1", () => {
  it("keeps passing sentences, counts removed ones per reason", () => {
    const r = runLayer1(
      [
        s(["P1.1"], "annual fee is 1.25% of assets", "The annual fee is 1.25% of assets."),
        s([], "", "An uncited claim."),
        s(["P7.7"], "", "A claim with an unknown ID."),
        s(["P2.1"], "", "The Basic plan fee is 50%."),
        s(["P1.2"], "", "See https://x.example."),
      ],
      set(),
      paid,
    );
    expect(r.kept.map((k) => k.cite)).toEqual([["P1.1"]]);
    expect(r.removed).toBe(4);
    expect(r.reasons).toEqual({ bad_citation: 2, number_mismatch: 1, format: 1 });
  });

  it("keeps at most 10 sentences", () => {
    const many = Array.from({ length: 12 }, () =>
      s(["P1.2"], "", "Fees are charged quarterly in arrears."),
    );
    const r = runLayer1(many, set(), paid);
    expect(r.kept.length).toBe(10);
    expect(r.removed).toBe(2);
  });
});
