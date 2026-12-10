import type { Citation, CitedStatement, ToolOutput, ToolResult } from "@sourcelens/shared";

/**
 * Hand-written tool results for unit tests and for checking the panels' states without a model.
 * Not used by the running app.
 */

const DOC = "8f3a3c2e-1d4b-4c55-9a51-2f6a8e7b9c10";
const VERSION = "3b6f1f0a-7a3e-4d0c-8a8b-6c1f2e3d4a5b";
const CHUNK = "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f";

export function citation(n: number, page: number, quote: string): Citation {
  return {
    n,
    documentId: DOC,
    versionId: VERSION,
    versionNo: 1,
    documentTitle: "Supplier Agreement",
    chunkId: CHUNK,
    page,
    quote,
    start: 0,
    end: quote.length,
    matchKind: "exact",
    rects: [{ page, x: 10, y: 20, w: 60, h: 2 }],
  };
}

export function statement(text: string, ...citations: Citation[]): CitedStatement {
  return { text, citations };
}

const c1 = citation(1, 4, "Payment is due within 30 days of the invoice date.");
const c2 = citation(2, 9, 'Either party may end the agreement with "90 days" notice.');
const c3 = citation(3, 12, "=SUM(A1:A2) is shown in the table.");

export const SUMMARY_OUTPUT: ToolOutput = {
  kind: "summary",
  sections: [
    {
      heading: "Payment",
      statements: [statement("Invoices are paid within 30 days.", c1)],
    },
    {
      heading: null,
      statements: [
        statement("Either party can end the agreement with 90 days' notice.", c2),
        statement("The table totals the fees.", c3, c1),
      ],
    },
  ],
};

export const FLASHCARDS_OUTPUT: Extract<ToolOutput, { kind: "flashcards" }> = {
  kind: "flashcards",
  cards: [
    { front: "When are invoices due?", back: [statement("Within 30 days.", c1)] },
    {
      front: '-How much "notice" ends it?',
      back: [statement("90 days, from either party.", c2)],
    },
  ],
};

export const SLIDES_OUTPUT: Extract<ToolOutput, { kind: "slides" }> = {
  kind: "slides",
  title: "Supplier Agreement",
  slides: [
    { title: "Payment", bullets: [statement("Invoices are paid within 30 days.", c1)] },
    {
      title: "Ending the agreement",
      bullets: [statement("90 days' notice from either party.", c2)],
    },
  ],
};

export const WRITER_OUTPUT: ToolOutput = {
  kind: "writer",
  paragraphs: [
    [statement("Invoices are paid within 30 days.", c1)],
    [statement("Either party can end it with 90 days' notice.", c2)],
  ],
};

export const RESEARCH_OUTPUT: ToolOutput = {
  kind: "research",
  title: "Payment and termination",
  sections: [
    { heading: "Payment", statements: [statement("Invoices are paid within 30 days.", c1)] },
    { heading: "Termination", statements: [statement("Notice is 90 days.", c2)] },
  ],
};

export function resultOf(output: ToolOutput): ToolResult {
  return {
    output,
    removedCount: 0,
    notices: [],
    provenance: {
      writer: { provider: "openrouter", model: "mock/writer" },
      judge: { provider: "openrouter", model: "mock/judge" },
      tier: "primary",
      privacy: "zdr",
    },
  };
}
