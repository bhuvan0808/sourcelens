// Small HTML helpers shared by the fixture and sample documents. Everything here is plain
// string building: the documents are rendered to PDF by make-fixtures.ts with Chromium.

export function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** A paragraph whose leading clause number (for example "5.1") is set in bold, as contracts do. */
export function clause(text: string): string {
  const match = /^(\d+(?:\.\d+)*)\s+(.*)$/s.exec(text);
  if (!match) return `<p>${esc(text)}</p>`;
  return `<p><b>${esc(match[1] ?? "")}</b> ${esc(match[2] ?? "")}</p>`;
}

/** A definition paragraph: the quoted term in bold, then the meaning. */
export function definition(term: string, meaning: string): string {
  return `<p class="def"><b>“${esc(term)}”</b> ${esc(meaning)}</p>`;
}

export interface TableSpec {
  caption?: string;
  head: string[];
  rows: string[][];
  /** Column indexes whose cells are right-aligned numbers. */
  numeric?: number[];
  /** Row indexes (into rows) set in bold, such as totals and section labels. */
  strong?: number[];
}

export function table(spec: TableSpec): string {
  const numeric = new Set(spec.numeric ?? []);
  const strong = new Set(spec.strong ?? []);
  const cls = (i: number) => (numeric.has(i) ? ' class="num"' : "");
  const head = spec.head.map((h, i) => `<th${cls(i)}>${esc(h)}</th>`).join("");
  const body = spec.rows
    .map((row, r) => {
      const cells = row.map((c, i) => `<td${cls(i)}>${esc(c)}</td>`).join("");
      return `<tr${strong.has(r) ? ' class="strong"' : ""}>${cells}</tr>`;
    })
    .join("\n");
  const caption = spec.caption ? `<p class="caption">${esc(spec.caption)}</p>\n` : "";
  return `${caption}<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

export const BASE_CSS = `
  html { font-family: Georgia, "Times New Roman", serif; font-size: 10.5pt; line-height: 1.45; color: #111; }
  body { margin: 0; }
  h1 { font-family: Arial, Helvetica, sans-serif; font-size: 20pt; line-height: 1.2; margin: 0 0 5mm; }
  h2 { font-family: Arial, Helvetica, sans-serif; font-size: 13pt; line-height: 1.25; margin: 7mm 0 3mm; break-after: avoid; }
  h3 { font-family: Arial, Helvetica, sans-serif; font-size: 11pt; margin: 5mm 0 2mm; break-after: avoid; }
  p { margin: 0 0 2.6mm; }
  p.meta { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; color: #333; }
  p.def { margin-left: 6mm; }
  p.caption { font-family: Arial, Helvetica, sans-serif; font-weight: bold; font-size: 10pt; margin: 5mm 0 2mm; break-after: avoid; }
  p.note { font-size: 9.5pt; font-style: italic; }
  table { border-collapse: collapse; width: 100%; font-size: 9.5pt; line-height: 1.3; margin: 0 0 4mm; }
  th, td { padding: 4px 12px; text-align: left; vertical-align: top; border-bottom: 0.5pt solid #9a9a9a; }
  th { font-family: Arial, Helvetica, sans-serif; font-weight: bold; border-bottom: 1pt solid #333; }
  th.num, td.num { text-align: right; }
  tr.strong td { font-weight: bold; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  .page-break { break-before: page; }
  ul, ol { margin: 0 0 3mm 6mm; padding-left: 5mm; }
  li { margin: 0 0 1.5mm; }
`;

export function htmlDocument(title: string, body: string, css = BASE_CSS): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head>
<body>
${body}
</body>
</html>`;
}

/** Chromium header and footer templates need explicit sizes; they render inside the page margins. */
export function headerTemplate(text: string): string {
  return `<div style="width:100%;font-family:Arial,Helvetica,sans-serif;font-size:8pt;color:#444;padding:0 20mm;display:flex;justify-content:space-between;"><span>${esc(text)}</span><span>Confidential</span></div>`;
}

export function footerTemplate(prefix = ""): string {
  const lead = prefix ? `${esc(prefix)} · ` : "";
  return `<div style="width:100%;font-family:Arial,Helvetica,sans-serif;font-size:8pt;color:#444;text-align:center;">${lead}Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`;
}
