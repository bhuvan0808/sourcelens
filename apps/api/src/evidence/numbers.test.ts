import { describe, expect, it } from "vitest";
import { extractNumbers, numberMultiset, numbersSupported } from "./numbers.js";

const values = (t: string) => extractNumbers(t).map((n) => n.value);

describe("extractNumbers", () => {
  it("removes thousands separators: comma, apostrophe, thin space", () => {
    expect(values("1,200 and 1'250'000 and 3\u2009500")).toEqual(["1200", "1250000", "3500"]);
  });

  it("reads decimals with a point", () => {
    expect(values("rate 1.25% or 0.5")).toEqual(["1.25", "0.5"]);
  });

  it("marks percentages, written as % or percent", () => {
    const t = extractNumbers("5% then 6 percent then 7 per cent then 8");
    expect(t.map((n) => n.percent)).toEqual([true, true, true, false]);
  });

  it("converts number words, including compounds", () => {
    expect(values("five days, twenty-one weeks, two hundred and fifty")).toEqual([
      "5",
      "21",
      "250",
    ]);
    expect(values("three million")).toEqual(["3000000"]);
    expect(values("1.2 million")).toEqual(["1200000"]);
  });

  it("does not read number words inside other words", () => {
    expect(values("someone often attends the tenth")).toEqual([]);
  });

  it("splits ranges into two numbers", () => {
    expect(values("10\u201320 days, 10 to 20 days, 10 - 20")).toEqual([
      "10",
      "20",
      "10",
      "20",
      "10",
      "20",
    ]);
    expect(extractNumbers("10\u201320").some((n) => n.negative)).toBe(false);
  });

  it("gives the digit groups of dates", () => {
    expect(values("9 December 2026")).toEqual(["9", "2026"]);
    expect(values("2026-12-10")).toEqual(["2026", "12", "10"]);
  });

  it("keeps a leading minus sign, but not a hyphen in a word", () => {
    expect(extractNumbers("fell -5%")[0]?.negative).toBe(true);
    expect(extractNumbers("COVID-19")[0]?.negative).toBe(false);
  });

  it("treats European decimals as written", () => {
    const t = extractNumbers("12,5 and 1.234,56");
    expect(t.map((n) => [n.value, n.european])).toEqual([
      ["12,5", true],
      ["1.234,56", true],
    ]);
  });

  it("ignores superscript footnote markers", () => {
    expect(values("fee\u00B9 of 5")).toEqual(["5"]);
  });
});

describe("numbersSupported", () => {
  it("rejects a changed amount: 1,200 versus 1,250", () => {
    expect(
      numbersSupported("The minimum is 1,250 dollars.", ["The minimum is 1,200 dollars."]),
    ).toBe(false);
    expect(
      numbersSupported("The minimum is 1,200 dollars.", ["The minimum is 1,200 dollars."]),
    ).toBe(true);
  });

  it("rejects 50% where the source says 5%", () => {
    expect(numbersSupported("The fee is 50%.", ["The fee is 5%."])).toBe(false);
    expect(numbersSupported("The fee is 5%.", ["The fee is 5%."])).toBe(true);
  });

  it("treats % and percent as the same, and words as digits", () => {
    expect(numbersSupported("The fee is five percent.", ["The fee is 5%."])).toBe(true);
    expect(numbersSupported("It lasts 1200 days.", ["It lasts 1,200 days."])).toBe(true);
  });

  it("requires a percentage where the text has one", () => {
    expect(numbersSupported("The fee is 5%.", ["Section 5 covers fees."])).toBe(false);
  });

  it("requires the same sign when the text gives one", () => {
    expect(numbersSupported("Revenue changed by -5%.", ["Revenue changed by 5%."])).toBe(false);
    // The sign is part of the token (DR 5.4), both ways: a claim of 5% is not backed by -5%, even
    // when a word carries the sign. Honest rewordings are dropped too; the guard fails closed.
    expect(numbersSupported("Revenue fell by 5%.", ["Revenue changed by -5%."])).toBe(false);
    expect(numbersSupported("Revenue was 5%.", ["Revenue changed by -5%."])).toBe(false);
    expect(numbersSupported("Revenue changed by -5%.", ["Revenue changed by -5%."])).toBe(true);
  });

  it("requires a percentage both ways, and reads the first number of a percent range", () => {
    expect(numbersSupported("The fee is 1.25 dollars.", ["The fee is 1.25%."])).toBe(false);
    expect(numbersSupported("The fee is 1.25%.", ["The fee is 1.25."])).toBe(false);
    expect(numbersSupported("Between 5 and 10%.", ["It is 5% or 10%."])).toBe(true);
  });

  it("reads digits of other scripts and look-alike letters in number words", () => {
    const cited = ["The annual fee is 1.25% of assets."];
    for (const n of ["９９", "٩٩", "९९", "𝟗𝟗"]) {
      expect(numbersSupported(`The fee is ${n}%.`, cited)).toBe(false);
      expect(numbersSupported(`The fee is ${n}%.`, ["The fee is 99%."])).toBe(true);
    }
    expect(numbersSupported("The fee is nіnety percent.", cited)).toBe(false);
  });

  it("fails European decimals closed: same characters only", () => {
    expect(numbersSupported("Le taux est 12,5.", ["Le taux est 12,5 %."])).toBe(true);
    expect(numbersSupported("Le taux est 12,5.", ["Le taux est 12.5."])).toBe(false);
    expect(numbersSupported("The rate is 12.5.", ["Le taux est 12,5."])).toBe(false);
  });

  it("passes text without numbers", () => {
    expect(numbersSupported("Fees are charged in arrears.", ["Nothing here."])).toBe(true);
  });

  it("counts heading text when passed in", () => {
    expect(numbersSupported("Section 7 covers fees.", ["Fees apply.", "7 Fees"])).toBe(true);
  });
});

describe("numberMultiset", () => {
  it("is order-independent and counts repeats", () => {
    expect(numberMultiset("5 and 10")).toBe(numberMultiset("10, then 5"));
    expect(numberMultiset("5 and 5")).not.toBe(numberMultiset("5"));
  });
});
