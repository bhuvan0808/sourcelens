// Markdown (.md, .markdown) to DocBlocks: ATX and Setext headings, bulleted and numbered lists
// with nesting, pipe tables, block quotes, fenced and indented code, and paragraphs. Inline
// markup is reduced to its text: links keep their words and lose their address, images keep
// their alt text, HTML tags are dropped. A small parser of our own, not CommonMark-complete; the
// text is untrusted document data and is only copied (invariant 11).
import type { DocBlock } from "@sourcelens/shared";

import { BlockWriter, cleanText, nestPrefix } from "./blocks";

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const SETEXT_1 = /^ {0,3}=+[ \t]*$/;
const SETEXT_2 = /^ {0,3}-+[ \t]*$/;
const THEMATIC = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>[ ]?(.*)$/;
const LIST_ITEM = /^([ \t]*)([-+*]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
const TABLE_DELIMITER = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:[ \t]*\S+/;
const INDENTED_CODE = /^(?: {4}|\t)/;

function indentWidth(raw: string): number {
  let width = 0;
  for (const ch of raw) width += ch === "\t" ? 4 : 1;
  return width;
}

/** Reduces inline markup to its text. */
export function stripInline(text: string): string {
  return (
    text
      // Code spans keep their content as written.
      .replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_m, _ticks, code: string) => code.trim())
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
      .replace(/<((?:https?|mailto):[^>\s]+)>/gi, "$1")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<\/?[A-Za-z][^>]*>/g, "")
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
      .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?=[^\w*]|$)/g, "$1$2")
      .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?=[^\w]|$)/g, "$1$2")
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
      .replace(/\\([!-/:-@[-`{-~])/g, "$1")
  );
}

/** Cells of a pipe-table row, with escaped pipes kept as text. */
export function splitTableRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === "\\" && row[i + 1] === "|") {
      current += "|";
      i++;
    } else if (ch === "|") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells.map((cell) => stripInline(cell.trim()));
}

/** Drops a YAML front matter block at the very start ("---" ... "---"). */
function withoutFrontMatter(lines: string[]): string[] {
  if (lines[0]?.trim() !== "---") return lines;
  for (let i = 1; i < Math.min(lines.length, 200); i++) {
    const line = lines[i]?.trim();
    if (line === "---" || line === "...") return lines.slice(i + 1);
  }
  return lines;
}

export function markdownToBlocks(source: string): DocBlock[] {
  const lines = withoutFrontMatter(cleanText(source).split("\n"));
  const writer = new BlockWriter();
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    // A soft break is a space; a hard break (two spaces or a backslash) stays a line break.
    const text = paragraph
      .map((line, index) => {
        const last = index === paragraph.length - 1;
        if (!last && (/ {2,}$/.test(line) || /\\$/.test(line))) {
          return `${stripInline(line.replace(/\\$/, "").trimEnd())}\n`;
        }
        return `${stripInline(line.trim())}${last ? "" : " "}`;
      })
      .join("");
    paragraph = [];
    if (text.trim()) writer.paragraph(text);
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;

    if (!line.trim()) {
      flushParagraph();
      i++;
      continue;
    }

    // Fenced code.
    const fence = FENCE.exec(line);
    if (fence) {
      flushParagraph();
      const marker = fence[1] as string;
      const code: string[] = [];
      i++;
      while (i < lines.length) {
        const next = lines[i] as string;
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(next);
        if (close && close[1]?.[0] === marker[0] && (close[1]?.length ?? 0) >= marker.length) {
          i++;
          break;
        }
        code.push(next);
        i++;
      }
      writer.code(code.join("\n"));
      continue;
    }

    // Setext headings underline the paragraph above them.
    if (paragraph.length > 0 && (SETEXT_1.test(line) || SETEXT_2.test(line))) {
      const text = stripInline(paragraph.join(" "));
      paragraph = [];
      writer.heading(SETEXT_1.test(line) ? 1 : 2, text);
      i++;
      continue;
    }

    const atx = ATX.exec(line);
    if (atx) {
      flushParagraph();
      writer.heading((atx[1] as string).length, stripInline(atx[2] ?? ""));
      i++;
      continue;
    }

    if (THEMATIC.test(line)) {
      flushParagraph();
      i++;
      continue;
    }

    if (LINK_DEFINITION.test(line) && paragraph.length === 0) {
      i++;
      continue;
    }

    // Block quotes: consecutive ">" lines, read as text.
    if (QUOTE.test(line)) {
      flushParagraph();
      const quoted: string[] = [];
      while (i < lines.length) {
        const match = QUOTE.exec(lines[i] as string);
        if (!match) break;
        quoted.push(match[1] ?? "");
        i++;
      }
      const text = quoted
        .map((q) => q.replace(/^(?:>[ ]?)+/, ""))
        .join("\n")
        .split(/\n[ \t]*\n/)
        .map((part) => stripInline(part.replace(/\n/g, " ").trim()))
        .filter(Boolean)
        .join("\n");
      if (text) writer.quote(text);
      continue;
    }

    // Pipe tables: a row, then a delimiter row, then rows until a blank line.
    const nextLine = lines[i + 1];
    if (
      line.includes("|") &&
      nextLine !== undefined &&
      TABLE_DELIMITER.test(nextLine) &&
      splitTableRow(nextLine).length === splitTableRow(line).length
    ) {
      flushParagraph();
      const rows: string[][] = [splitTableRow(line)];
      i += 2;
      while (i < lines.length) {
        const row = lines[i] as string;
        if (!row.trim() || !row.includes("|")) break;
        rows.push(splitTableRow(row));
        i++;
      }
      writer.table(rows);
      continue;
    }

    // Lists.
    const item = LIST_ITEM.exec(line);
    if (item && (paragraph.length === 0 || item[3])) {
      flushParagraph();
      const firstMarker = item[2] as string;
      const ordered = /\d/.test(firstMarker);
      const items: string[] = [];
      const indents: number[] = [];
      while (i < lines.length) {
        const current = lines[i] as string;
        if (!current.trim()) {
          // A blank line ends the list unless an item or an indented line follows.
          const after = lines[i + 1];
          if (after !== undefined && (LIST_ITEM.test(after) || /^[ \t]{2,}\S/.test(after))) {
            i++;
            continue;
          }
          break;
        }
        const match = LIST_ITEM.exec(current);
        if (match) {
          const indent = indentWidth(match[1] ?? "");
          const marker = match[2] as string;
          if (indent === 0 && indents.length > 0 && /\d/.test(marker) !== ordered) break;
          while (indents.length > 0 && indent < (indents[indents.length - 1] as number)) {
            indents.pop();
          }
          if (indents.length === 0 || indent > (indents[indents.length - 1] as number)) {
            indents.push(indent);
          }
          const level = indents.length - 1;
          items.push(`${nestPrefix(level)}${stripInline((match[3] ?? "").trim())}`);
          i++;
          continue;
        }
        if (/^[ \t]+\S/.test(current) && items.length > 0) {
          // A continuation line of the item above.
          items[items.length - 1] = `${items[items.length - 1]} ${stripInline(current.trim())}`;
          i++;
          continue;
        }
        if (FENCE.test(current) || ATX.test(current) || QUOTE.test(current)) break;
        if (items.length > 0 && !THEMATIC.test(current)) {
          // A lazy continuation line.
          items[items.length - 1] = `${items[items.length - 1]} ${stripInline(current.trim())}`;
          i++;
          continue;
        }
        break;
      }
      writer.list(ordered, items);
      continue;
    }

    // Indented code, only where it cannot continue a paragraph.
    if (paragraph.length === 0 && INDENTED_CODE.test(line)) {
      const code: string[] = [];
      while (i < lines.length) {
        const current = lines[i] as string;
        if (INDENTED_CODE.test(current)) code.push(current.replace(INDENTED_CODE, ""));
        else if (!current.trim()) code.push("");
        else break;
        i++;
      }
      writer.code(code.join("\n"));
      continue;
    }

    paragraph.push(line);
    i++;
  }
  flushParagraph();
  return writer.done();
}
