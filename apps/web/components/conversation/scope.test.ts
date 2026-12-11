import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { DocumentSummary } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";

import { exampleQuestions, sampleStarters } from "@/components/conversation/scope";

type Sample = Pick<DocumentSummary, "isSample" | "activeVersion">;

function sample(fileName: string, isSample = true): Sample {
  return {
    isSample,
    activeVersion: {
      id: "00000000-0000-4000-8000-000000000001",
      versionNo: 1,
      status: "ready",
      fileName,
      byteSize: 1,
      pageCount: 1,
      createdAt: "2026-12-11T00:00:00.000Z",
      publishedAt: "2026-12-11T00:00:00.000Z",
      progress: null,
      coverage: null,
      errorCode: null,
    },
  };
}

interface GoldenItem {
  id: string;
  document?: string;
  question: string;
}

const golden = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../../eval/golden.json", import.meta.url)), "utf8"),
) as { items: GoldenItem[] };

function goldenQuestions(ids: readonly string[]): string[] {
  return ids.map((id) => {
    const item = golden.items.find((entry) => entry.id === id);
    if (!item) throw new Error(`golden.json has no item ${id}`);
    return item.question;
  });
}

describe("sampleStarters", () => {
  it("gives the supplier agreement three golden-set questions, word for word", () => {
    expect(sampleStarters(sample("supplier-agreement.pdf"))).toEqual(
      goldenQuestions(["prose-05", "table-04", "prose-07"]),
    );
  });

  it("gives the annual report three golden-set questions, word for word", () => {
    expect(sampleStarters(sample("annual-report.pdf"))).toEqual(
      goldenQuestions(["prose-01", "prose-02", "table-03"]),
    );
  });

  it("never offers the two table questions the evaluation could not answer", () => {
    const refused = goldenQuestions(["table-01", "table-02"]);
    const offered = [
      ...(sampleStarters(sample("supplier-agreement.pdf")) ?? []),
      ...(sampleStarters(sample("annual-report.pdf")) ?? []),
    ];
    for (const question of refused) expect(offered).not.toContain(question);
  });

  it("gives nothing for a document that is not a sample, whatever its file is called", () => {
    expect(sampleStarters(sample("supplier-agreement.pdf", false))).toBeNull();
  });

  it("gives nothing for an unknown sample, a sample without a version, or no document", () => {
    expect(sampleStarters(sample("something-else.pdf"))).toBeNull();
    expect(sampleStarters({ isSample: true, activeVersion: null })).toBeNull();
    expect(sampleStarters(undefined)).toBeNull();
  });
});

describe("exampleQuestions", () => {
  it("keeps three question shapes for every scope", () => {
    for (const kind of ["one", "several", "all"] as const) {
      expect(exampleQuestions(kind)).toHaveLength(3);
    }
  });
});
