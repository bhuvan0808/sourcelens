// Text for the PDF standard fonts (Helvetica, Courier). They draw only the WinAnsi (Windows-1252)
// character set, and pdf-lib throws on anything else, so every string is passed through here
// before it is measured or drawn. Common typography outside the set (spaces, dashes, quotes,
// bullets, ligatures, arrows) becomes its nearest WinAnsi form, accented letters outside Latin-1
// lose their accents, and anything that is still not drawable becomes "?" and is counted.

/** Code points outside ASCII and Latin-1 that WinAnsi can draw (pdf-lib's Windows-1252 table). */
const WINANSI_EXTRA: ReadonlySet<number> = new Set([
  0x152, 0x153, 0x160, 0x161, 0x178, 0x17d, 0x17e, 0x192, 0x2c6, 0x2dc, 0x2013, 0x2014, 0x2018,
  0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039, 0x203a,
  0x20ac, 0x2122,
]);

/** Whether the standard fonts can draw this code point. */
export function isWinAnsi(codePoint: number): boolean {
  return (
    (codePoint >= 0x20 && codePoint <= 0x7e) ||
    (codePoint >= 0xa0 && codePoint <= 0xff) ||
    WINANSI_EXTRA.has(codePoint)
  );
}

const SPACE = " ";
const BULLET = "•";

/** Typography outside WinAnsi, drawn as its nearest WinAnsi text. */
const SUBSTITUTES: ReadonlyMap<number, string> = new Map<number, string>([
  // Spaces: no-break, en and em quads and spaces, thin, hair, narrow no-break, ogham, ideographic.
  [0x00a0, SPACE],
  [0x1680, SPACE],
  ...Array.from({ length: 11 }, (_, i) => [0x2000 + i, SPACE] as [number, string]),
  [0x202f, SPACE],
  [0x205f, SPACE],
  [0x3000, SPACE],
  // Line and paragraph separators.
  [0x2028, "\n"],
  [0x2029, "\n"],
  // Hyphens, dashes and minus signs.
  [0x2010, "-"],
  [0x2011, "-"],
  [0x2012, "–"],
  [0x2015, "—"],
  [0x2043, "-"],
  [0x2212, "-"],
  [0xfe58, "—"],
  [0xfe63, "-"],
  [0xff0d, "-"],
  // Quotes, apostrophes and primes.
  [0x02bb, "‘"],
  [0x02bc, "’"],
  [0x201b, "‘"],
  [0x201f, "“"],
  [0x2032, "'"],
  [0x2033, '"'],
  [0x2035, "'"],
  [0x2036, '"'],
  [0x275b, "‘"],
  [0x275c, "’"],
  [0x275d, "“"],
  [0x275e, "”"],
  // Bullets.
  [0x2023, BULLET],
  [0x2024, "."],
  [0x2027, BULLET],
  [0x2219, BULLET],
  [0x25aa, BULLET],
  [0x25ab, BULLET],
  [0x25a0, BULLET],
  [0x25a1, BULLET],
  [0x25b8, BULLET],
  [0x25ba, BULLET],
  [0x25b6, BULLET],
  [0x25c6, BULLET],
  [0x25c7, BULLET],
  [0x25cb, BULLET],
  [0x25cf, BULLET],
  [0x25e6, BULLET],
  [0x2666, BULLET],
  [0x2756, BULLET],
  [0x27a2, BULLET],
  [0x29bf, BULLET],
  // Ellipses and dot leaders.
  [0x2025, ".."],
  [0x22ef, "…"],
  // Arrows and comparisons.
  [0x2190, "<-"],
  [0x2192, "->"],
  [0x2194, "<->"],
  [0x21d0, "<="],
  [0x21d2, "=>"],
  [0x21d4, "<=>"],
  [0x2264, "<="],
  [0x2265, ">="],
  [0x2260, "!="],
  [0x2248, "~"],
  [0x2243, "~"],
  [0x223c, "~"],
  // Slashes, asterisks and numero.
  [0x2044, "/"],
  [0x2215, "/"],
  [0x2217, "*"],
  [0x2116, "No."],
]);

/** Letters that have no Unicode decomposition but an obvious unaccented form. */
const LETTERS: ReadonlyMap<number, string> = new Map([
  [0x0110, "D"],
  [0x0111, "d"],
  [0x0126, "H"],
  [0x0127, "h"],
  [0x0131, "i"],
  [0x013f, "L"],
  [0x0140, "l"],
  [0x0141, "L"],
  [0x0142, "l"],
  [0x0166, "T"],
  [0x0167, "t"],
  [0x0180, "b"],
  [0x0197, "I"],
  [0x01b5, "Z"],
  [0x01b6, "z"],
  [0x0237, "j"],
  [0x0268, "i"],
]);

const COMBINING_MARKS = /\p{M}/gu;
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;

function isControl(codePoint: number): boolean {
  return codePoint < 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f);
}

function substitute(codePoint: number): string | undefined {
  if (isWinAnsi(codePoint)) return String.fromCodePoint(codePoint);
  return SUBSTITUTES.get(codePoint);
}

/**
 * The character without its accents or compatibility form ("ő" to "o", "ﬁ" to "fi", "①" to "1"),
 * when every part of the result can be drawn; "" for a lone combining mark; null otherwise.
 */
function fold(ch: string, codePoint: number): string | null {
  const letter = LETTERS.get(codePoint);
  if (letter) return letter;
  const decomposed = ch.normalize("NFKD");
  const base = decomposed.replace(COMBINING_MARKS, "");
  if (base === "") return "";
  if (decomposed === ch) return null;
  let out = "";
  for (const part of base) {
    const mapped = substitute(part.codePointAt(0) ?? 0);
    if (mapped === undefined) return null;
    out += mapped;
  }
  return out;
}

export interface WinAnsiText {
  text: string;
  /** Characters that could not be drawn and became "?". */
  replaced: number;
}

/**
 * The text as the standard fonts can draw it. Line feeds and tabs are kept for the layout
 * (carriage returns become line feeds); other control and invisible formatting characters are
 * removed. Characters with no drawable form become "?" and are counted in `replaced`.
 */
export function toWinAnsi(input: string): WinAnsiText {
  let text = "";
  let replaced = 0;
  for (const ch of input.replace(/\r\n?/g, "\n").normalize("NFC")) {
    const codePoint = ch.codePointAt(0) ?? 0;
    if (codePoint === 0x0a || codePoint === 0x09) {
      text += ch;
      continue;
    }
    if (isControl(codePoint) || INVISIBLE.test(ch)) continue;
    const mapped = substitute(codePoint) ?? fold(ch, codePoint);
    if (mapped === null) {
      text += "?";
      replaced++;
    } else {
      text += mapped;
    }
  }
  return { text, replaced };
}

/** Characters that carry text: not whitespace, not control or invisible formatting characters. */
export function visibleCharCount(input: string): number {
  let count = 0;
  for (const ch of input) {
    const codePoint = ch.codePointAt(0) ?? 0;
    if (isControl(codePoint) || /\s/u.test(ch) || INVISIBLE.test(ch)) continue;
    count++;
  }
  return count;
}
