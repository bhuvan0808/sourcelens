"use client";

import type { ToolOutput } from "@sourcelens/shared";

import {
  citationMarkers,
  exportFileName,
  outputStatements,
  uniqueCitations,
} from "@/components/tools/export";

/** Saves text as a file through a temporary object URL. Nothing leaves the browser. */
export function downloadText(content: string, fileName: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/**
 * The slides as a PowerPoint file, built in the browser with pptxgenjs, which loads only when
 * this runs: a title slide, one slide per slide with bullets ending in "[n]", and a last
 * "Sources" slide listing each number with its document and page (from the database). Colours
 * are left to PowerPoint's default theme.
 */
export async function downloadSlidesPptx(
  output: Extract<ToolOutput, { kind: "slides" }>,
  documentLabel: string,
): Promise<void> {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pres = new PptxGenJS();
  pres.layout = "LAYOUT_WIDE";
  pres.title = output.title;

  const cover = pres.addSlide();
  cover.addText(output.title, { x: 0.8, y: 2.4, w: 11.7, h: 1.4, fontSize: 40, bold: true });
  cover.addText(
    `From “${documentLabel}”. Every bullet was checked against its source; [n] marks the source on the last slide.`,
    { x: 0.8, y: 3.9, w: 11.7, h: 1, fontSize: 16 },
  );

  for (const slide of output.slides) {
    const page = pres.addSlide();
    page.addText(slide.title, { x: 0.6, y: 0.4, w: 12.1, h: 1, fontSize: 30, bold: true });
    page.addText(
      slide.bullets.map((bullet) => {
        const markers = citationMarkers(bullet.citations);
        return {
          text: markers ? `${bullet.text.trim()} ${markers}` : bullet.text.trim(),
          options: { bullet: true, breakLine: true },
        };
      }),
      { x: 0.8, y: 1.6, w: 11.7, h: 5.3, fontSize: 20, valign: "top", paraSpaceAfter: 8 },
    );
  }

  const citations = uniqueCitations(outputStatements(output));
  if (citations.length > 0) {
    const sources = pres.addSlide();
    sources.addText("Sources", { x: 0.6, y: 0.4, w: 12.1, h: 1, fontSize: 30, bold: true });
    sources.addText(
      citations.map((citation) => ({
        text: `[${citation.n}] ${citation.documentTitle}, page ${citation.page}`,
        options: { breakLine: true },
      })),
      { x: 0.8, y: 1.6, w: 11.7, h: 5.3, fontSize: 16, valign: "top", paraSpaceAfter: 6 },
    );
  }

  await pres.writeFile({ fileName: exportFileName(documentLabel, "slides", "pptx") });
}
