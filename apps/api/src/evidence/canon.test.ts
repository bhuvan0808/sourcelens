import { describe, expect, it } from "vitest";
import { canon, canonSlice, toOriginal } from "./canon.js";
import { approxSearch } from "./fuzzy.js";

function back(text: string, needle: string): string {
  const c = canon(text);
  const at = c.s.indexOf(needle);
  expect(at).toBeGreaterThanOrEqual(0);
  const { start, end } = toOriginal(c, at, at + needle.length);
  return text.slice(start, end);
}

describe("canon", () => {
  it("maps curly quotes, primes and dashes to ASCII", () => {
    expect(canon("\u201CIt\u2019s\u201D \u2013 a \u2014 b \u2212 c \u2032").s).toBe(
      "\"it's\" - a - b - c '",
    );
  });

  it("expands the ellipsis character and vulgar fractions", () => {
    expect(canon("wait\u2026 \u00BD cup").s).toBe("wait... 1/2 cup");
  });

  it("drops zero-width characters and soft hyphens", () => {
    expect(canon("man\u00ADage\u200Bment fee\uFEFF \u2060x").s).toBe("management fee x");
  });

  it("joins hyphenated line breaks before a lowercase letter only", () => {
    expect(canon("manage-\nment").s).toBe("management");
    expect(canon("manage- \r\n  ment").s).toBe("management");
    expect(canon("manage\u00AD\nment").s).toBe("management");
    expect(canon("COVID-\n19").s).toBe("covid- 19");
    expect(canon("Anglo-\nSaxon").s).toBe("anglo- saxon");
  });

  it("turns superscripts and subscripts into spaces", () => {
    expect(canon("fee\u00B9 is 10\u00B2 H\u2082O").s).toBe("fee is 10 h o");
  });

  it("applies NFKC per grapheme: ligatures and full-width forms", () => {
    expect(canon("\uFB01nancial \uFF21\uFF22\uFF23").s).toBe("financial abc");
  });

  it("lowercases, strips Markdown and collapses whitespace", () => {
    expect(canon("  **Bold**   `code`\u00A0~x~\t\nEnd  ").s).toBe("bold code x end");
  });

  it("keeps an exact offset map back to the original text", () => {
    const text = "The \uFB01nal fee\u00AD is \u201C1.25%\u201D \u2014 charged quarterly.";
    expect(back(text, "final fee is")).toBe("\uFB01nal fee\u00AD is");
    expect(back(text, '"1.25%" - charged')).toBe("\u201C1.25%\u201D \u2014 charged");
    const c = canon(text);
    expect(c.start.length).toBe(c.s.length);
    expect(c.end.length).toBe(c.s.length);
  });

  it("maps a whole ligature when a match covers part of it", () => {
    const text = "x \uFB01 y";
    const c = canon(text);
    expect(c.s).toBe("x fi y");
    expect(toOriginal(c, 2, 3)).toEqual({ start: 2, end: 3 });
  });

  it("offsets of a slice are in the full text", () => {
    const text = "Alpha beta. Gamma \u201Cdelta\u201D.";
    const c = canonSlice(text, 12, text.length);
    const at = c.s.indexOf('"delta"');
    const r = toOriginal(c, at, at + 7);
    expect(text.slice(r.start, r.end)).toBe("\u201Cdelta\u201D");
  });

  it("handles astral characters and combining marks", () => {
    const text = "e\u0301t\u00E9 \u{1F600} ok";
    const c = canon(text);
    expect(c.s).toBe("\u00E9t\u00E9 \u{1F600} ok");
    const r = toOriginal(c, 0, 1);
    expect(text.slice(r.start, r.end)).toBe("e\u0301");
  });
});

describe("approxSearch", () => {
  it("finds an exact match with zero errors", () => {
    expect(approxSearch("the quick brown fox", "brown", 1)).toEqual({
      start: 10,
      end: 15,
      errors: 0,
    });
  });

  it("finds a match with substitutions, insertions and deletions", () => {
    const m = approxSearch("fees are charged quarterly in arrears", "fees ar chargd quartrly", 3);
    expect(m?.errors).toBe(3);
    expect(m?.start).toBe(0);
  });

  it("returns null over the error budget", () => {
    expect(approxSearch("completely different text", "the annual fee", 2)).toBeNull();
  });

  it("returns null for empty inputs", () => {
    expect(approxSearch("", "abc", 1)).toBeNull();
    expect(approxSearch("abc", "", 1)).toBeNull();
  });

  it("prefers the alignment with the fewest errors", () => {
    const m = approxSearch("annual fea ... annual fee", "annual fee", 2);
    expect(m).toEqual({ start: 15, end: 25, errors: 0 });
  });
});
