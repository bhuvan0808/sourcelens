import { describe, expect, it } from "vitest";
import {
  addWords,
  hyphenJoin,
  locateQuote,
  normalizeForMatch,
  normalizeText,
} from "./normalize.js";

describe("normalizeText", () => {
  it("expands ligatures and full-width forms", () => {
    expect(normalizeText("ﬁnal oﬃce ＡＢＣ")).toBe("final office ABC");
  });

  it("removes soft hyphens, zero-width characters, direction marks and the byte-order mark", () => {
    expect(normalizeText("con­tract​ ter⁠ms﻿\u200E")).toBe("contract terms");
  });

  it("drops control characters and turns every kind of space into one plain space", () => {
    expect(normalizeText("a  b\t\nc")).toBe("a b c");
    expect(normalizeText("x\u0007y\u0000z")).toBe("xyz");
    expect(normalizeText("  padded  ")).toBe(" padded ");
  });

  it("maps symbol-font bullets to a bullet and drops other private-use characters", () => {
    expect(normalizeText(" First item")).toBe("• First item");
    expect(normalizeText("Total")).toBe("Total");
  });
});

describe("hyphenJoin", () => {
  const vocabulary = new Set<string>();
  addWords(vocabulary, "Management meeting on the kick-off. Kick and off are words too.");

  it("closes up a word broken at the line end", () => {
    expect(hyphenJoin("manage-", "ment", vocabulary)).toBe("drop");
    expect(hyphenJoin("organi-", "sation", new Set())).toBe("drop");
  });

  it("keeps the hyphen of a compound", () => {
    expect(hyphenJoin("kick-", "off", vocabulary)).toBe("keep");
    expect(hyphenJoin("thirty-", "six", new Set())).toBe("keep");
    expect(hyphenJoin("well-", "known", new Set())).toBe("keep");
    expect(hyphenJoin("pre-", "Raphaelite", new Set())).toBe("keep");
    expect(hyphenJoin("pages 4 to page-", "12", new Set())).toBe("keep");
  });

  it("joins with a space when the line does not end in a hyphen, and always closes a soft hyphen", () => {
    expect(hyphenJoin("payment", "terms", vocabulary)).toBe("space");
    expect(hyphenJoin("kick", "off", vocabulary, true)).toBe("drop");
  });

  it("collects lowercase words and the parts of compounds", () => {
    expect([...vocabulary]).toEqual(
      expect.arrayContaining(["management", "kick-off", "kick", "off", "words"]),
    );
  });
});

describe("normalizeForMatch", () => {
  it("folds case, accents, quotes and dashes", () => {
    expect(normalizeForMatch("Don’t — STOP, café!").text).toBe("don t stop cafe");
    expect(normalizeForMatch("don't - stop cafe").text).toBe("don t stop cafe");
  });

  it("keeps currency signs, percentages and section signs", () => {
    expect(normalizeForMatch("€5,000 (20%) under §4").text).toBe("€5 000 20% under §4");
  });

  it("maps every character back to its range in the original text", () => {
    const original = "  The “ﬁnal” Café — 15 %";
    const form = normalizeForMatch(original);
    expect(form.text).toBe("the final cafe 15 %");
    expect(form.starts).toHaveLength(form.text.length);
    expect(form.ends).toHaveLength(form.text.length);
    for (let i = 0; i < form.text.length; i++) {
      const source = original.slice(form.starts[i], form.ends[i]);
      if (form.text[i] === " ") expect(source.trim().length <= 1).toBe(true);
      else expect(normalizeForMatch(source).text).toContain(form.text[i]);
    }
    // Both letters of the "ﬁ" ligature map to the one source character.
    const f = form.text.indexOf("final");
    expect(original.slice(form.starts[f], form.ends[f + 1])).toBe("ﬁ");
  });
});

describe("locateQuote", () => {
  it("finds a quote despite different quotes, dashes and spacing, in original offsets", () => {
    const haystack = "Clause 6.3: The “Supplier” shall pay within 30 days — no later.";
    const found = locateQuote(haystack, '"Supplier" shall pay within 30\ndays - no later');
    expect(found).not.toBeNull();
    expect(haystack.slice(found?.start, found?.end)).toBe(
      "Supplier” shall pay within 30 days — no later",
    );
  });

  it("matches whole words only", () => {
    expect(locateQuote("payable within 15 days", "5 days")).toBeNull();
    expect(locateQuote("payable within 15 days", "15 days")).toEqual({ start: 15, end: 22 });
  });

  it("ignores case and accents and can start after an offset", () => {
    expect(locateQuote("Le CAFÉ est fermé", "cafe est ferme")).toEqual({ start: 3, end: 17 });
    const twice = "Pay 5 days. Pay 5 days.";
    expect(locateQuote(twice, "pay 5 days")).toEqual({ start: 0, end: 10 });
    expect(locateQuote(twice, "pay 5 days", 1)).toEqual({ start: 12, end: 22 });
  });

  it("returns null for an empty or absent quote", () => {
    expect(locateQuote("Some text.", "  — ")).toBeNull();
    expect(locateQuote("Some text.", "other text")).toBeNull();
  });
});
