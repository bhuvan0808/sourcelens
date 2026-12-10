import { describe, expect, it } from "vitest";

import {
  citationMarkers,
  csvCell,
  exportFileName,
  flashcardsCsv,
  outputStatements,
  statementWithMarkers,
  toolMarkdown,
  toolPlainText,
  uniqueCitations,
} from "@/components/tools/export";
import {
  citation,
  FLASHCARDS_OUTPUT,
  RESEARCH_OUTPUT,
  SLIDES_OUTPUT,
  SUMMARY_OUTPUT,
  statement,
  WRITER_OUTPUT,
} from "@/components/tools/fixtures";

describe("markers", () => {
  it("lists each number once, in order", () => {
    expect(citationMarkers([{ n: 2 }, { n: 1 }, { n: 2 }])).toBe("[2][1]");
    expect(citationMarkers([])).toBe("");
  });

  it("appends markers to a statement", () => {
    const c = citation(3, 5, "quoted");
    expect(statementWithMarkers(statement("  A fact.  ", c))).toBe("A fact. [3]");
    expect(statementWithMarkers(statement("No source."))).toBe("No source.");
  });

  it("collects distinct citations by number", () => {
    const numbers = uniqueCitations(outputStatements(SUMMARY_OUTPUT)).map((c) => c.n);
    expect(numbers).toEqual([1, 2, 3]);
  });
});

describe("toolPlainText", () => {
  it("keeps headings, markers and a sources list", () => {
    const text = toolPlainText(SUMMARY_OUTPUT);
    expect(text).toContain("Payment\nInvoices are paid within 30 days. [1]");
    expect(text).toContain("The table totals the fees. [3][1]");
    expect(text).toContain("Sources\n[1] Supplier Agreement, page 4: “Payment is due");
    expect(text.indexOf("Sources")).toBeGreaterThan(text.indexOf("[3][1]"));
  });

  it("numbers flashcards and slides", () => {
    expect(toolPlainText(FLASHCARDS_OUTPUT)).toContain(
      "1. When are invoices due?\nWithin 30 days. [1]",
    );
    const slides = toolPlainText(SLIDES_OUTPUT);
    expect(slides.startsWith("Supplier Agreement\n\n1. Payment\n- Invoices")).toBe(true);
  });

  it("writes writer paragraphs and research sections", () => {
    expect(toolPlainText(WRITER_OUTPUT)).toContain(
      "Invoices are paid within 30 days. [1]\n\nEither party",
    );
    expect(toolPlainText(RESEARCH_OUTPUT)).toContain("Payment and termination\n\nPayment\n");
  });
});

describe("toolMarkdown", () => {
  it("writes a titled document with sections and sources", () => {
    const md = toolMarkdown(SUMMARY_OUTPUT, "Supplier Agreement");
    expect(md.startsWith("# Summary: Supplier Agreement\n\n## Payment\n\n")).toBe(true);
    expect(md).toContain("## Sources\n\n- [1] Supplier Agreement, page 4:");
    expect(md).toContain("- [3] Supplier Agreement, page 12:");
    expect(md.endsWith("\n")).toBe(true);
  });

  it("uses the result's own title for research and slides", () => {
    expect(toolMarkdown(RESEARCH_OUTPUT, "ignored").startsWith("# Payment and termination\n")).toBe(
      true,
    );
    expect(toolMarkdown(SLIDES_OUTPUT, "x")).toContain("## 2. Ending the agreement\n\n- 90 days");
  });

  it("flattens line breaks in headings", () => {
    const md = toolMarkdown(
      {
        kind: "research",
        title: "Line\n# injected",
        sections: [{ heading: "A\nB", statements: [statement("S.", citation(1, 1, "q"))] }],
      },
      "x",
    );
    expect(md).toContain("# Line # injected\n");
    expect(md).toContain("## A B\n");
  });
});

describe("CSV", () => {
  it("quotes cells and doubles quotes", () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("a,b\nc")).toBe('"a,b\nc"');
  });

  it("neutralises cells a spreadsheet would run as formulas", () => {
    expect(csvCell("=SUM(A1:A2)")).toBe(`"'=SUM(A1:A2)"`);
    expect(csvCell("+1")).toBe(`"'+1"`);
    expect(csvCell("-2")).toBe(`"'-2"`);
    expect(csvCell("@cmd")).toBe(`"'@cmd"`);
    expect(csvCell("plain")).toBe('"plain"');
  });

  it("writes one row per card, front then back with markers and sources", () => {
    const csv = flashcardsCsv(FLASHCARDS_OUTPUT);
    const rows = csv.split("\r\n");
    expect(rows).toHaveLength(3);
    expect(rows[2]).toBe("");
    expect(rows[0]).toBe(
      '"When are invoices due?","Within 30 days. [1] (Sources: [1] Supplier Agreement, page 4)"',
    );
    expect(rows[1].startsWith(`"'-How much ""notice"" ends it?",`)).toBe(true);
  });
});

describe("exportFileName", () => {
  it("slugs the label", () => {
    expect(exportFileName("Supplier Agreement (2026)", "summary", "md")).toBe(
      "supplier-agreement-2026-summary.md",
    );
    expect(exportFileName("Café ü", "flashcards", "csv")).toBe("cafe-u-flashcards.csv");
    expect(exportFileName("???", "slides", "pptx")).toBe("sourcelens-slides.pptx");
  });
});
