// Number tokens for the numeric guard and the fuzzy-match number lock (docs/DECISIONS.md 5.4).
// Digit groups with optional sign, currency and percent; thousands separators removed; number
// words converted; ranges and dates give one token per number. European decimals ("12,5",
// "1.234,56") fail closed: they match only the same characters in the cited text.

export interface NumberToken {
  /** Canonical value ("1200", "12.5"); for a European decimal, the token as written. */
  value: string;
  negative: boolean;
  percent: boolean;
  european: boolean;
}

const UNITS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const SCALES: Record<string, number> = {
  hundred: 100,
  thousand: 1_000,
  million: 1_000_000,
  billion: 1_000_000_000,
};
const WORDS = [...Object.keys(UNITS), ...Object.keys(SCALES)].join("|");

// A digit run (with separators inside it) or a number word. Currency before, percent after.
const TOKEN = new RegExp(
  `(?<![\\p{N}])(\\d(?:[\\d,.'\\u2009\\u202F]*\\d)?)|(?<![\\p{L}])(${WORDS})(?![\\p{L}])`,
  "gu",
);
// A percent sign, or the first number of a range that ends in one ("5 to 10%", "5-10%").
const PERCENT_AFTER =
  /^\s?(?:(?:%|٪|percent(?![\p{L}])|per cent(?![\p{L}]))|(?:-|to|and|or)\s?\d[\d.,]*\s?(?:%|٪|percent(?![\p{L}])|per cent(?![\p{L}])))/u;

// Look-alike letters of other scripts, folded to Latin so that a number word spelt with one
// ("nіnety") is still read as a number. Applied to the claim and to the cited text alike.
const CONFUSABLES: Record<string, string> = {
  а: "a",
  е: "e",
  о: "o",
  і: "i",
  ѕ: "s",
  х: "x",
  у: "y",
  р: "p",
  с: "c",
  һ: "h",
  ј: "j",
  ԁ: "d",
  ԛ: "q",
  ԝ: "w",
  ѵ: "v",
  т: "t",
  н: "h",
  к: "k",
  м: "m",
  в: "b",
  г: "r",
  ο: "o",
  ι: "i",
  ν: "v",
  ε: "e",
  τ: "t",
  χ: "x",
  υ: "u",
  ρ: "p",
  α: "a",
  κ: "k",
  η: "n",
  ω: "w",
  ı: "i",
  ɡ: "g",
  ո: "n",
  ս: "u",
  օ: "o",
  հ: "h",
};

const NON_ASCII = /[^\0-\x7F]/gu;
const IS_DIGIT = /^\p{Nd}$/u;

/**
 * Decimal digits of any script as ASCII digits. Unicode lays each script's digits out as runs of
 * ten from zero, so the value is the distance back to the start of the run, modulo ten.
 */
function asciiDigits(text: string): string {
  return text.replace(NON_ASCII, (ch) => {
    if (!IS_DIGIT.test(ch)) return ch;
    const cp = ch.codePointAt(0) ?? 0;
    let back = 0;
    while (back < 60 && IS_DIGIT.test(String.fromCodePoint(cp - back - 1))) back++;
    return String(back % 10);
  });
}
const JOIN_WORDS = /^(?:[\s-]+(?:and\s+)?|\s+)$/u;

function prepare(text: string): string {
  // Superscripts go first (footnote marks), then NFKC so that full-width and mathematical digits
  // and letters read as what the user sees; then the digits and look-alikes of other scripts.
  const plain = text
    .replace(/\p{Cf}/gu, "")
    .replace(/[\u00B2\u00B3\u00B9\u2070-\u209F]/gu, " ")
    // NFKC would turn the thin spaces used as thousands separators into plain spaces.
    .split(/([  ])/u)
    .map((part, i) => (i % 2 === 1 ? part : part.normalize("NFKC")))
    .join("")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\u2010-\u2015\u2212]/gu, "-")
    .replace(/[\u2018\u2019\u2032]/gu, "'")
    .toLowerCase();
  return asciiDigits(plain).replace(NON_ASCII, (ch) => CONFUSABLES[ch] ?? ch);
}

function canonical(n: number): string {
  return String(Number(n.toPrecision(12)));
}

interface Raw {
  index: number;
  end: number;
  /** Plain numeric value, or null for a European decimal. */
  value: number | null;
  written: string;
  word: boolean;
  scale: number | null;
}

function parseDigits(body: string): Array<{ value: number | null; written: string }> {
  if (/^\d{1,3}(?:[,'\u2009\u202F]\d{3})+(?:\.\d+)?$/u.test(body)) {
    return [{ value: Number(body.replace(/[,'\u2009\u202F]/gu, "")), written: body }];
  }
  if (/^\d+(?:\.\d+)?$/.test(body)) return [{ value: Number(body), written: body }];
  if (/^\d+,\d{1,2}$|^\d+,\d{4,}$|^\d{1,3}(?:\.\d{3})+,\d+$/.test(body)) {
    return [{ value: null, written: body }];
  }
  // Lists, section numbers and other runs ("3.2.1", "10,20,30"): one integer per digit group.
  return body
    .split(/\D+/)
    .filter((g) => g.length > 0)
    .map((g) => ({ value: Number(g), written: g }));
}

/** Number tokens of a text, in order. */
export function extractNumbers(input: string): NumberToken[] {
  const text = prepare(input);
  const raws: Raw[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const index = m.index ?? 0;
    const end = index + m[0].length;
    if (m[1] !== undefined) {
      for (const part of parseDigits(m[1])) {
        raws.push({
          index,
          end,
          value: part.value,
          written: part.written,
          word: false,
          scale: null,
        });
      }
    } else if (m[2] !== undefined) {
      const w = m[2];
      raws.push({
        index,
        end,
        value: UNITS[w] ?? null,
        written: w,
        word: true,
        scale: SCALES[w] ?? null,
      });
    }
  }

  const tokens: NumberToken[] = [];
  let k = 0;
  while (k < raws.length) {
    const first = raws[k] as Raw;
    const start = first.index;
    let end = first.end;
    if (first.value === null && !first.word) {
      tokens.push({
        value: first.written,
        negative: false,
        percent: PERCENT_AFTER.test(text.slice(end)),
        european: true,
      });
      k++;
      continue;
    }
    // Combine a run of number words (and a digit run followed by scale words).
    let total = 0;
    let current = first.scale !== null ? first.scale : (first.value ?? 0);
    let j = k + 1;
    while (j < raws.length) {
      const next = raws[j] as Raw;
      if (!next.word) break;
      if (!JOIN_WORDS.test(text.slice(end, next.index))) break;
      if (!first.word && next.scale === null) break;
      if (next.scale !== null) {
        if (next.scale === 100) current = (current || 1) * 100;
        else {
          total += (current || 1) * next.scale;
          current = 0;
        }
      } else current += next.value ?? 0;
      end = next.end;
      j++;
    }
    const value = total + current;
    const before = text.slice(0, start);
    const negative =
      /-$/.test(before) &&
      !/[\p{L}\p{N}]$/u.test(before.slice(0, -1)) &&
      !/\p{N}\s*$/u.test(before.slice(0, -1));
    tokens.push({
      value: canonical(value),
      negative,
      percent: PERCENT_AFTER.test(text.slice(end)),
      european: false,
    });
    k = j;
  }
  return tokens;
}

/**
 * Whether every number of `text` is backed by a number of `cited`. Sign and percent are part of
 * the token (DR 5.4) and must match both ways: "5%" is not backed by "-5%", nor "1.25" by "1.25%".
 * This also drops some honest rewordings ("fell by 5%" for "-5%"): the guard fails closed. A
 * European decimal needs the same characters.
 */
export function numbersSupported(text: string, cited: readonly string[]): boolean {
  const pool = cited.flatMap((c) => extractNumbers(c));
  const raw = cited.map(prepare).join("\n");
  for (const t of extractNumbers(text)) {
    if (t.european) {
      if (!raw.includes(t.value)) return false;
      continue;
    }
    const found = pool.some(
      (c) =>
        !c.european && c.value === t.value && c.negative === t.negative && c.percent === t.percent,
    );
    if (!found) return false;
  }
  return true;
}

/** Number tokens as a sorted multiset key, for the fuzzy-match number lock. */
export function numberMultiset(text: string): string {
  return extractNumbers(text)
    .map((t) => `${t.negative ? "-" : ""}${t.value}${t.percent ? "%" : ""}`)
    .sort()
    .join("|");
}
