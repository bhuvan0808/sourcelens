// Text normalisation. `normalizeText` runs on every text run before any offset is recorded, so the
// stored content, the offsets in its layout and the text sent to a model are one and the same
// string. `normalizeForMatch` is a lenient form for finding a quoted passage again: it keeps a map
// back to the original offsets, so a match always resolves to stored text.

// Control characters (Unicode category Cc) other than the ones that separate words, which the
// whitespace rule below turns into spaces.
const CONTROL = /[^\P{Cc}\t\n\v\f\r\u0085]/gu;
// Soft hyphen, joiners, direction marks and the byte-order mark. U+034F (combining grapheme
// joiner) is a combining mark, so it sits outside the character class.
const INVISIBLE =
  /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|\u034F/g;
const WHITESPACE = /[\t\n\v\f\r \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g;
// Symbol fonts (Wingdings, Symbol) put bullets in the private use area.
const PUA_BULLETS = /[\uF06C\uF06E\uF075\uF076\uF0A7\uF0B7\uF0D8\uF0E0\uF0FC]/g;
const PUA = /[\uE000-\uF8FF]/g;
const BULLET = "\u2022";

/**
 * Unicode NFKC (which also expands ligatures such as "ﬁ" and full-width forms), soft hyphens and
 * other invisible characters removed, control characters dropped, every kind of space turned into
 * one plain space. Leading and trailing spaces are kept (collapsed); callers trim.
 */
export function normalizeText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(PUA_BULLETS, BULLET)
    .replace(PUA, "")
    .replace(INVISIBLE, "")
    .replace(CONTROL, "")
    .replace(WHITESPACE, " ");
}

/** Whether a raw run ends in a soft hyphen (a discretionary break the author did not type). */
export function endsWithSoftHyphen(raw: string): boolean {
  return /\u00AD\s*$/.test(raw);
}

const NUMBER_WORDS = new Set([
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
]);

// Prefixes that are written with a hyphen far more often than closed up.
const HYPHEN_PREFIXES = new Set([
  "non",
  "self",
  "co",
  "ex",
  "cross",
  "well",
  "anti",
  "multi",
  "semi",
]);

/**
 * How to join a line that ends in a hyphen to the next line.
 * - "drop": a word broken across the lines ("manage-" + "ment" → "management");
 * - "keep": a hyphenated compound broken at its hyphen ("thirty-" + "six" → "thirty-six");
 * - "space": not a hyphenated line end at all.
 * `vocabulary` holds the lowercase words of the whole document, which settles most cases: if the
 * closed-up or the hyphenated form appears elsewhere, that is the form used.
 */
export function hyphenJoin(
  left: string,
  right: string,
  vocabulary: ReadonlySet<string>,
  softHyphen = false,
): "drop" | "keep" | "space" {
  if (softHyphen) return "drop";
  const leftMatch = /(\p{L}+)[-\u2010]$/u.exec(left);
  if (!leftMatch) return "space";
  const rightMatch = /^(\p{L}+)/u.exec(right);
  if (!rightMatch) return /^\p{N}/u.test(right) ? "keep" : "space";
  const leftPart = (leftMatch[1] ?? "").toLowerCase();
  const rightPart = rightMatch[1] ?? "";
  if (/^\p{Lu}/u.test(rightPart)) return "keep";
  const rightLower = rightPart.toLowerCase();
  if (vocabulary.has(`${leftPart}-${rightLower}`)) return "keep";
  if (vocabulary.has(`${leftPart}${rightLower}`)) return "drop";
  if (NUMBER_WORDS.has(leftPart) || HYPHEN_PREFIXES.has(leftPart)) return "keep";
  // Both halves are words in their own right: most likely a compound ("kick-off", "full-price").
  if (leftPart.length > 1 && vocabulary.has(leftPart) && vocabulary.has(rightLower)) return "keep";
  return "drop";
}

/** Lowercase words of a text, hyphenated compounds included, for `hyphenJoin`. */
export function addWords(vocabulary: Set<string>, text: string): void {
  for (const match of text.matchAll(/\p{L}+(?:[-\u2010]\p{L}+)*/gu)) {
    const word = match[0].toLowerCase().replaceAll("\u2010", "-");
    vocabulary.add(word);
    if (word.includes("-")) for (const part of word.split("-")) vocabulary.add(part);
  }
}

// ---------- Lenient matching ----------

/** Text in lenient form, with the original [start, end) of every character. */
export interface MatchForm {
  text: string;
  starts: number[];
  ends: number[];
}

const KEEP = /[\p{L}\p{N}\p{Sc}%§&+=<>°]/u;
const MARK = /\p{M}/gu;

/**
 * Lenient form for matching quotes: compatibility-decomposed, accents and case removed, and every
 * run of whitespace, punctuation, quotes and dashes collapsed into one space (so curly and straight
 * quotes, or a hyphen and an en dash, compare equal). Letters, digits, currency signs and a few
 * meaningful symbols (% § & + = < > °) are kept. `starts[i]` and `ends[i]` give the original
 * range of character i.
 */
export function normalizeForMatch(text: string): MatchForm {
  let out = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let pendingSpace = -1;
  let i = 0;
  for (const ch of text) {
    const start = i;
    i += ch.length;
    const folded = ch.normalize("NFKD").replace(MARK, "").toLowerCase();
    for (const c of folded) {
      if (KEEP.test(c)) {
        if (pendingSpace >= 0 && out.length > 0) {
          out += " ";
          starts.push(pendingSpace);
          ends.push(pendingSpace + 1);
        }
        pendingSpace = -1;
        out += c;
        // A character that expands ("ﬁ" → "fi") maps every output character to the whole source.
        for (let k = 0; k < c.length; k++) {
          starts.push(start);
          ends.push(i);
        }
      } else if (pendingSpace < 0) {
        pendingSpace = start;
      }
    }
  }
  return { text: out, starts, ends };
}

/**
 * Finds `quote` inside `haystack` in lenient form, on word boundaries ("5 days" does not match
 * inside "15 days"), and returns the range in `haystack`'s original offsets.
 */
export function locateQuote(
  haystack: string,
  quote: string,
  fromIndex = 0,
): { start: number; end: number } | null {
  const h = normalizeForMatch(haystack);
  const q = normalizeForMatch(quote).text;
  if (q.length === 0) return null;
  let index = h.text.indexOf(q);
  while (index >= 0) {
    const endIndex = index + q.length;
    const before = index === 0 || h.text[index - 1] === " ";
    const after = endIndex === h.text.length || h.text[endIndex] === " ";
    const start = h.starts[index] ?? 0;
    if (before && after && start >= fromIndex) {
      return { start, end: h.ends[endIndex - 1] ?? start };
    }
    index = h.text.indexOf(q, index + 1);
  }
  return null;
}
