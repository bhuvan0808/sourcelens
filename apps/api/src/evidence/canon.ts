// canon(text): the canonical form quotes are matched in (docs/DECISIONS.md 5.4). Not plain NFKC:
// the steps run in a fixed order and every canonical character keeps the UTF-16 range of the
// original text it came from, so a match always maps back to stored `content`.

export interface Canon {
  /** Canonical text. */
  s: string;
  /** For canonical character k, the original UTF-16 range [start[k], end[k]). */
  start: Int32Array;
  end: Int32Array;
}

// Step 1: invisible characters (category Cf: soft hyphen, zero-width space and joiners, word
// joiner, BOM, direction marks).
const INVISIBLE = /^\p{Cf}$/u;
// Step 3: superscript and subscript characters (footnote markers, exponents).
const SUPER_SUB = /^[\u00B2\u00B3\u00B9\u2070-\u209F]$/u;
// Step 4: every Unicode space (and the ASCII whitespace controls) becomes one plain space.
const SPACE = /^[\p{Zs}\t\n\v\f\r\u0085\u2028\u2029]$/u;
const EXPLICIT: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201A": "'",
  "\u201B": "'",
  "\u2032": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u201E": '"',
  "\u201F": '"',
  "\u2033": '"',
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "-",
  "\u2015": "-",
  "\u2212": "-",
  "\u2026": "...",
  "\u00BD": "1/2",
  "\u00BC": "1/4",
  "\u00BE": "3/4",
};
// Step 7: Markdown emphasis and code characters.
const MARKDOWN = new Set(["*", "`", "~"]);
// Step 2: "-" then a line break (spaces around it allowed) then a lowercase letter.
// A hyphen (U+2010) or a soft hyphen at a line end is joined the same way.
const LINE_END_HYPHEN = /^[-\u2010\u00AD][ \t]*\r?\n[ \t]*(?=\p{Ll})/u;

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

export function canon(text: string): Canon {
  // Steps 1 to 4, per code point, each output piece keeping its source range.
  let mid = "";
  const midStart: number[] = [];
  const midEnd: number[] = [];
  const push = (piece: string, s: number, e: number) => {
    mid += piece;
    for (let k = 0; k < piece.length; k++) {
      midStart.push(s);
      midEnd.push(e);
    }
  };
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i) ?? 0;
    const ch = String.fromCodePoint(cp);
    const s = i;
    const e = i + ch.length;
    if (ch === "-" || ch === "\u2010" || ch === "\u00AD") {
      const joined = LINE_END_HYPHEN.exec(text.slice(i, i + 16));
      if (joined) {
        i += joined[0].length;
        continue;
      }
    }
    if (INVISIBLE.test(ch)) {
      i = e;
      continue;
    }
    if (SUPER_SUB.test(ch)) push(" ", s, e);
    else if (EXPLICIT[ch] !== undefined) push(EXPLICIT[ch], s, e);
    else if (SPACE.test(ch)) push(" ", s, e);
    else push(ch, s, e);
    i = e;
  }

  // Steps 5 to 8: NFKC and lowercase per grapheme, Markdown stripped, whitespace collapsed.
  let out = "";
  const outStart: number[] = [];
  const outEnd: number[] = [];
  let pendingSpace: [number, number] | null = null;
  for (const seg of graphemes.segment(mid)) {
    const last = seg.index + seg.segment.length - 1;
    const s = midStart[seg.index] ?? 0;
    const e = midEnd[last] ?? s;
    const folded = seg.segment.normalize("NFKC").toLowerCase();
    for (const c of folded) {
      if (MARKDOWN.has(c)) continue;
      if (/^\s$/u.test(c)) {
        if (pendingSpace === null) pendingSpace = [s, e];
        continue;
      }
      if (pendingSpace !== null && out.length > 0) {
        out += " ";
        outStart.push(pendingSpace[0]);
        outEnd.push(pendingSpace[1]);
      }
      pendingSpace = null;
      out += c;
      for (let k = 0; k < c.length; k++) {
        outStart.push(s);
        outEnd.push(e);
      }
    }
  }
  return { s: out, start: Int32Array.from(outStart), end: Int32Array.from(outEnd) };
}

/** Canonical form of a slice of `text`, with ranges in `text`'s own offsets. */
export function canonSlice(text: string, from: number, to: number): Canon {
  const c = canon(text.slice(from, to));
  for (let k = 0; k < c.s.length; k++) {
    c.start[k] = (c.start[k] ?? 0) + from;
    c.end[k] = (c.end[k] ?? 0) + from;
  }
  return c;
}

/** Original [start, end) of the canonical range [a, b). */
export function toOriginal(c: Canon, a: number, b: number): { start: number; end: number } {
  return { start: c.start[a] ?? 0, end: c.end[b - 1] ?? 0 };
}
