import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { isWinAnsi, toWinAnsi, visibleCharCount } from "./winansi.js";

/** Text from code points, so invisible and unusual characters are spelled out in the test. */
const chars = (...codePoints: number[]) => String.fromCodePoint(...codePoints);

describe("toWinAnsi", () => {
  it("keeps ASCII, Latin-1 letters and the punctuation WinAnsi has", () => {
    const text = "Café Ünïcödé ß ø Å · ½ © “quoted” ‘single’ – — … • € ™ Œuvre Š";
    expect(toWinAnsi(text)).toEqual({ text, replaced: 0 });
  });

  it("turns typography outside WinAnsi into its nearest drawable form", () => {
    // Thin, narrow no-break, en and ideographic spaces.
    const spaces = `a${chars(0x2009)}b${chars(0x202f)}c${chars(0x2002)}d${chars(0x3000)}e`;
    expect(toWinAnsi(spaces).text).toBe("a b c d e");
    // Minus sign, hyphen, non-breaking hyphen.
    const dashes = `x ${chars(0x2212)} y ${chars(0x2010)} z ${chars(0x2011)} w`;
    expect(toWinAnsi(dashes).text).toBe("x - y - z - w");
    expect(toWinAnsi("→ ← ⇒ ≤ ≥ ≠").text).toBe("-> <- => <= >= !=");
    expect(toWinAnsi("● one ◦ two ‣ three").text).toBe("• one • two • three");
    expect(toWinAnsi("‛odd‟ ′ ″").text).toBe("‘odd“ ' \"");
    expect(toWinAnsi("⋯").text).toBe("…");
    // A ligature, a circled digit; the micro sign is Latin-1 and stays.
    expect(toWinAnsi(`${chars(0xfb01)}ne ${chars(0x2460)} µ`).text).toBe("fine 1 µ");
    // Latin-1 letters (ó, á) stay; letters outside it lose their accents.
    expect(toWinAnsi("Gdańsk Łódź Dvořák Erdős").text).toBe("Gdansk Lódz Dvorák Erdos");
    expect(toWinAnsi("№ 5").text).toBe("No. 5");
  });

  it("keeps the no-break space, which WinAnsi draws as a space", () => {
    const text = `10${chars(0xa0)}kg`;
    expect(toWinAnsi(text)).toEqual({ text, replaced: 0 });
  });

  it("removes control and invisible formatting characters, keeping line feeds and tabs", () => {
    // NUL, BEL, zero-width space, BOM, soft hyphen, zero-width joiner, right-to-left override,
    // next line (C1).
    const hidden = [0x00, 0x07, 0x200b, 0xfeff, 0xad, 0x200d, 0x202e, 0x85];
    const text = hidden.map((cp, i) => `${"abcdefgh"[i]}${chars(cp)}`).join("");
    expect(toWinAnsi(`${text}i`)).toEqual({ text: "abcdefghi", replaced: 0 });
    expect(toWinAnsi("one\r\ntwo\rthree\tfour\n").text).toBe("one\ntwo\nthree\tfour\n");
  });

  it("replaces anything else with ? and counts each character once", () => {
    expect(toWinAnsi(`漢字 ${chars(0x1f600)} Ω`)).toEqual({ text: "?? ? ?", replaced: 4 });
    // A variation selector is invisible formatting: only the heart is replaced.
    expect(toWinAnsi(chars(0x2764, 0xfe0f))).toEqual({ text: "?", replaced: 1 });
    expect(toWinAnsi("Привет")).toEqual({ text: "??????", replaced: 6 });
  });

  it("composes decomposed accents before checking them", () => {
    expect(toWinAnsi(`Cafe${chars(0x301)}`)).toEqual({ text: "Café", replaced: 0 });
  });
});

describe("isWinAnsi", () => {
  it("accepts only what the standard fonts can encode", async () => {
    const doc = await PDFDocument.create();
    const fonts = await Promise.all([
      doc.embedFont(StandardFonts.Helvetica),
      doc.embedFont(StandardFonts.HelveticaBold),
      doc.embedFont(StandardFonts.Courier),
    ]);
    let accepted = 0;
    for (let cp = 0; cp <= 0x2200; cp++) {
      if (!isWinAnsi(cp)) continue;
      accepted++;
      for (const font of fonts) {
        expect(() => font.encodeText(chars(cp))).not.toThrow();
        expect(font.widthOfTextAtSize(chars(cp), 10)).toBeGreaterThanOrEqual(0);
      }
    }
    expect(accepted).toBeGreaterThan(200);
    expect(isWinAnsi(0x7f)).toBe(false);
    expect(isWinAnsi(0x9f)).toBe(false);
    expect(isWinAnsi(0x2212)).toBe(false);
  });

  it("is what toWinAnsi leaves, apart from line feeds, tabs and ?", () => {
    const sample = Array.from({ length: 0x3100 }, (_, i) => chars(i)).join("");
    for (const ch of toWinAnsi(sample).text) {
      const cp = ch.codePointAt(0) ?? 0;
      expect(cp === 0x0a || cp === 0x09 || cp === 0x3f || isWinAnsi(cp)).toBe(true);
    }
  });
});

describe("visibleCharCount", () => {
  it("counts characters that carry text, not spaces or invisible formatting", () => {
    expect(visibleCharCount(` a b\tc\n${chars(0x200b)}${chars(0xa0)}d `)).toBe(4);
    expect(visibleCharCount("漢字")).toBe(2);
    expect(visibleCharCount("")).toBe(0);
  });
});
