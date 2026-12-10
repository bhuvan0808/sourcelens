import type { Citation, CitedStatement, ToolKind, ToolOutput } from "@sourcelens/shared";

/**
 * Plain-text, Markdown and CSV copies of a tool result. Pure, so they are unit-tested. Every
 * statement keeps its citation numbers as "[n]" markers and every copy ends with the sources the
 * numbers point to: title and page from the database (invariant 7), never from model output.
 * Statement text is the verified text exactly as shown; it is never interpreted as HTML here.
 */

/** "[1][3]" for a statement's citations, in order, each number once. */
export function citationMarkers(citations: readonly Pick<Citation, "n">[]): string {
  const numbers = [...new Set(citations.map((citation) => citation.n))];
  return numbers.map((n) => `[${n}]`).join("");
}

/** The statement with its markers: "Payment is due in 30 days. [2]". */
export function statementWithMarkers(statement: CitedStatement): string {
  const text = statement.text.trim();
  const markers = citationMarkers(statement.citations);
  return markers ? `${text} ${markers}` : text;
}

/** Every statement of a result, in reading order. */
export function outputStatements(output: ToolOutput): CitedStatement[] {
  switch (output.kind) {
    case "summary":
    case "research":
      return output.sections.flatMap((section) => section.statements);
    case "flashcards":
      return output.cards.flatMap((card) => card.back);
    case "slides":
      return output.slides.flatMap((slide) => slide.bullets);
    case "writer":
      return output.paragraphs.flat();
  }
}

/** The distinct citations of some statements, by number. The first occurrence of a number wins. */
export function uniqueCitations(statements: readonly CitedStatement[]): Citation[] {
  const byNumber = new Map<number, Citation>();
  for (const statement of statements) {
    for (const citation of statement.citations) {
      if (!byNumber.has(citation.n)) byNumber.set(citation.n, citation);
    }
  }
  return [...byNumber.values()].sort((a, b) => a.n - b.n);
}

/** "[2] Supplier Agreement, page 14" (with the verified quote when `withQuote`). */
export function sourceLine(citation: Citation, withQuote: boolean): string {
  const base = `[${citation.n}] ${citation.documentTitle}, page ${citation.page}`;
  const quote = citation.quote.replace(/\s+/g, " ").trim();
  return withQuote && quote ? `${base}: “${quote}”` : base;
}

function sourcesBlock(output: ToolOutput, heading: string): string {
  const citations = uniqueCitations(outputStatements(output));
  if (citations.length === 0) return "";
  return [heading, ...citations.map((citation) => sourceLine(citation, true))].join("\n");
}

function joinStatements(statements: readonly CitedStatement[]): string {
  return statements.map(statementWithMarkers).join(" ");
}

/** The tool's name as a person would say it. */
export const TOOL_TITLES: Record<ToolKind, string> = {
  summary: "Summary",
  flashcards: "Flashcards",
  slides: "Slides",
  writer: "Writer",
  research: "Research",
};

/**
 * The result as plain text for the clipboard: headings on their own lines, statements with
 * "[n]" markers, then "Sources".
 */
export function toolPlainText(output: ToolOutput): string {
  const parts: string[] = [];
  switch (output.kind) {
    case "summary":
      for (const section of output.sections) {
        parts.push(
          section.heading
            ? `${section.heading}\n${joinStatements(section.statements)}`
            : joinStatements(section.statements),
        );
      }
      break;
    case "research":
      parts.push(output.title);
      for (const section of output.sections) {
        parts.push(`${section.heading}\n${joinStatements(section.statements)}`);
      }
      break;
    case "writer":
      for (const paragraph of output.paragraphs) parts.push(joinStatements(paragraph));
      break;
    case "flashcards":
      output.cards.forEach((card, index) => {
        parts.push(`${index + 1}. ${card.front}\n${joinStatements(card.back)}`);
      });
      break;
    case "slides":
      parts.push(output.title);
      output.slides.forEach((slide, index) => {
        const bullets = slide.bullets.map((bullet) => `- ${statementWithMarkers(bullet)}`);
        parts.push([`${index + 1}. ${slide.title}`, ...bullets].join("\n"));
      });
      break;
  }
  const sources = sourcesBlock(output, "Sources");
  if (sources) parts.push(sources);
  return parts.join("\n\n");
}

/** Text that came from a model or a document, kept from turning into Markdown headings or lists. */
function markdownLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The result as Markdown, for a .md download: a title, sections with "##" headings, statements
 * with "[n]" markers, and a "Sources" section.
 */
export function toolMarkdown(output: ToolOutput, documentLabel: string): string {
  const lines: string[] = [];
  const title =
    output.kind === "research" || output.kind === "slides"
      ? markdownLine(output.title)
      : `${TOOL_TITLES[output.kind]}: ${markdownLine(documentLabel)}`;
  lines.push(`# ${title}`, "");

  switch (output.kind) {
    case "summary":
    case "research":
      for (const section of output.sections) {
        if (section.heading) lines.push(`## ${markdownLine(section.heading)}`, "");
        lines.push(joinStatements(section.statements), "");
      }
      break;
    case "writer":
      for (const paragraph of output.paragraphs) lines.push(joinStatements(paragraph), "");
      break;
    case "flashcards":
      output.cards.forEach((card, index) => {
        lines.push(
          `## ${index + 1}. ${markdownLine(card.front)}`,
          "",
          joinStatements(card.back),
          "",
        );
      });
      break;
    case "slides":
      output.slides.forEach((slide, index) => {
        lines.push(`## ${index + 1}. ${markdownLine(slide.title)}`, "");
        for (const bullet of slide.bullets) lines.push(`- ${statementWithMarkers(bullet)}`);
        lines.push("");
      });
      break;
  }

  const citations = uniqueCitations(outputStatements(output));
  if (citations.length > 0) {
    lines.push("## Sources", "");
    for (const citation of citations) lines.push(`- ${sourceLine(citation, true)}`);
    lines.push("");
  }
  lines.push("Checked against the sources by SourceLens. Each [n] marks the source it came from.");
  return `${lines.join("\n")}\n`;
}

/**
 * One CSV cell (RFC 4180): quoted, quotes doubled. A cell that a spreadsheet would read as a
 * formula (it starts with =, +, -, @, a tab or a carriage return) gets a leading apostrophe, so
 * document text can never run as a formula when the file is opened.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Flashcards as CSV for Anki or Quizlet: two columns, front and back, no header row (both tools
 * would import a header as a card). The back ends with the card's own sources, so a card makes
 * sense away from SourceLens.
 */
export function flashcardsCsv(output: Extract<ToolOutput, { kind: "flashcards" }>): string {
  const rows = output.cards.map((card) => {
    const sources = uniqueCitations(card.back)
      .map((citation) => sourceLine(citation, false))
      .join("; ");
    const back = sources
      ? `${joinStatements(card.back)} (Sources: ${sources})`
      : joinStatements(card.back);
    return `${csvCell(markdownLine(card.front))},${csvCell(back)}`;
  });
  return `${rows.join("\r\n")}\r\n`;
}

/** A file name from a document title: "supplier-agreement-summary.md". */
export function exportFileName(label: string, kind: ToolKind, extension: string): string {
  const slug = label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `${slug || "sourcelens"}-${kind}.${extension}`;
}
