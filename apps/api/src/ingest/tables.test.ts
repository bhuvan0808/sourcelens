import { describe, expect, it } from "vitest";
import { formatRow, isNumericCell, unitsFromCaption } from "./tables.js";

describe("formatRow", () => {
  it("writes Header: value pairs, leaves out empty cells and labels nothing without a header", () => {
    expect(formatRow(["No.", "Milestone", "Amount (EUR)"], ["1", "Kick-off", "48,000.00"])).toBe(
      "No.: 1; Milestone: Kick-off; Amount (EUR): 48,000.00",
    );
    expect(formatRow(["", "Note", "2026 £m"], ["Goodwill", "", "84.3"])).toBe(
      "Goodwill; 2026 £m: 84.3",
    );
    expect(formatRow(["A", "B"], ["", ""])).toBe("");
  });
});

describe("isNumericCell", () => {
  it.each(["48,000.00", "(88.5)", "–", "-", "12%", "£4.1m", "€ 1,200", "2026", "0.5x"])(
    "treats %j as a number",
    (cell) => {
      expect(isNumericCell(cell)).toBe(true);
    },
  );

  it.each(["", "Q4 2027", "Chair", "15 March 2027", "n/a"])("treats %j as text", (cell) => {
    expect(isNumericCell(cell)).toBe(false);
  });
});

describe("unitsFromCaption", () => {
  it("reads units stated in a caption", () => {
    expect(unitsFromCaption("Table 2 — Payment schedule (amounts in EUR, excluding VAT)")).toBe(
      "EUR",
    );
    expect(unitsFromCaption("Table 4 — Revenue by segment (£m)")).toBe("£m");
    expect(unitsFromCaption("Figures are stated in thousands of pounds")).toBe(
      "thousands of pounds",
    );
    expect(unitsFromCaption("Table 7 — Margin by quarter (%)")).toBe("%");
  });

  it("returns null when there are none", () => {
    expect(unitsFromCaption(null)).toBeNull();
    expect(unitsFromCaption("Table 9 — Board and committee attendance in 2026")).toBeNull();
  });
});
