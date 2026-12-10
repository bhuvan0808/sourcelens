import { describe, expect, it } from "vitest";
import type { EvidencePassage } from "./types.js";
import {
  buildUnits,
  enumIds,
  proseUnitRanges,
  selectPassages,
  tableUnitRanges,
  unitText,
} from "./units.js";

function p(content: string, kind: EvidencePassage["kind"] = "prose"): EvidencePassage {
  return {
    chunkId: `c-${content.length}`,
    documentId: "d",
    versionId: "v",
    versionNo: 1,
    documentTitle: "T",
    kind,
    content,
    context: "T (v1) > p. 1",
    headingPath: [],
    pageNo: 1,
    layout: [],
  };
}

const slices = (text: string, ranges: Array<[number, number]>) =>
  ranges.map(([s, e]) => text.slice(s, e));

describe("proseUnitRanges", () => {
  it("splits sentences and trims spaces", () => {
    const t = "  The annual fee is 1.25% of assets.  Fees are charged quarterly in arrears.  ";
    expect(slices(t, proseUnitRanges(t))).toEqual([
      "The annual fee is 1.25% of assets.",
      "Fees are charged quarterly in arrears.",
    ]);
  });

  it("merges a segment that ends in a known abbreviation into the next", () => {
    const t = "Costs include travel, meals, etc. Other costs are excluded from the total.";
    expect(slices(t, proseUnitRanges(t))).toEqual([t]);
  });

  it("merges a segment under 20 characters into the next", () => {
    const t = "Yes. The policy applies to every employee of the company.";
    expect(slices(t, proseUnitRanges(t))).toEqual([t]);
  });

  it("merges a short last segment into the previous one", () => {
    const t = "The policy applies to every employee of the company. Always.";
    expect(slices(t, proseUnitRanges(t))).toEqual([t]);
  });

  it("splits a unit over 600 characters at the separator nearest the middle", () => {
    const half = "word ".repeat(70).trim();
    const t = `${half}, ${half}; ${half}.`;
    const units = slices(t, proseUnitRanges(t));
    expect(units.length).toBeGreaterThan(1);
    for (const u of units) expect(u.length).toBeLessThanOrEqual(600);
    expect(
      units
        .join(" ")
        .replace(/[,;] ?/g, " ")
        .replace(/\s+/g, " "),
    ).toBe(t.replace(/[,;] ?/g, " ").replace(/\s+/g, " "));
  });
});

describe("tableUnitRanges", () => {
  it("gives one unit per non-empty line", () => {
    const t = "Plan: Basic; Fee: 5%\n\nPlan: Premium; Fee: 2.5%\n";
    expect(slices(t, tableUnitRanges(t))).toEqual([
      "Plan: Basic; Fee: 5%",
      "Plan: Premium; Fee: 2.5%",
    ]);
  });
});

describe("buildUnits", () => {
  it("labels units P{i}.{j} from 1 and maps them to UTF-16 offsets", () => {
    const set = buildUnits([
      p("The annual fee is 1.25% of assets. Fees are charged quarterly in arrears."),
      p("Plan: Basic; Fee: 5%\nPlan: Premium; Fee: 2.5%", "table_rows"),
    ]);
    expect(set.units.map((u) => u.id)).toEqual(["P1.1", "P1.2", "P2.1", "P2.2"]);
    expect(unitText(set, "P1.2")).toBe("Fees are charged quarterly in arrears.");
    expect(unitText(set, "P2.2")).toBe("Plan: Premium; Fee: 2.5%");
    expect(set.idMap.get("P2.1")?.kind).toBe("row");
    expect(set.idMap.get("P1.1")?.kind).toBe("sentence");
    expect(unitText(set, "P3.1")).toBeNull();
  });

  it("enum IDs only up to maxEnumIds (128 paid, 64 free)", () => {
    const many = Array.from({ length: 70 }, (_, k) => `Sentence number ${k} is long enough.`).join(
      " ",
    );
    const set = buildUnits([p(many)]);
    expect(set.units.length).toBe(70);
    expect(enumIds(set, 128)?.length).toBe(70);
    expect(enumIds(set, 64)).toBeNull();
  });
});

describe("selectPassages", () => {
  it("keeps passages that fit the budget, in rank order", () => {
    const a = p("a".repeat(400));
    const b = p("b".repeat(4000));
    const c = p("c".repeat(400));
    expect(selectPassages([a, b, c], 300)).toEqual([a, c]);
  });
});
