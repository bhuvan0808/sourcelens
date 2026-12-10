import { describe, expect, it } from "vitest";
import type { GoldenItem } from "../golden.schema.js";
import { refusalOf } from "./api.js";
import { LOCAL_API, PROD_API, parseArgs, planUsers, selectItems } from "./plan.js";
import { goldenItem } from "./sample-events.js";
import { testEmail } from "./supabase.js";

const items = (document: string, n: number, over: Partial<GoldenItem> = {}): GoldenItem[] =>
  Array.from({ length: n }, (_, i) =>
    goldenItem({ id: `${document}-${i + 1}`, document, ...over }),
  );

describe("parseArgs", () => {
  it("prod uses the hosted API and the defaults", () => {
    expect(parseArgs(["--target", "prod"])).toMatchObject({
      target: "prod",
      api: PROD_API,
      subset: undefined,
      only: [],
      maxUsd: 0.5,
      out: "eval/results",
      users: 3,
      perUser: 10,
      paceMs: 11_000,
    });
  });

  it("local takes --api, with a default, in both flag forms", () => {
    expect(parseArgs(["--target", "local"]).api).toBe(LOCAL_API);
    expect(parseArgs(["--target=local", "--api=http://127.0.0.1:4100/"]).api).toBe(
      "http://127.0.0.1:4100",
    );
    expect(
      parseArgs([
        "--target",
        "local",
        "--subset",
        "5",
        "--only",
        "a-01, b-02",
        "--max-usd",
        "0.1",
        "--out",
        "tmp/out",
      ]),
    ).toMatchObject({ subset: 5, only: ["a-01", "b-02"], maxUsd: 0.1, out: "tmp/out" });
  });

  it("refuses bad input instead of guessing", () => {
    expect(() => parseArgs([])).toThrow("--target");
    expect(() => parseArgs(["--target", "staging"])).toThrow("--target");
    expect(() => parseArgs(["--target", "prod", "--api", "http://localhost:4000"])).toThrow(
      "--api",
    );
    expect(() => parseArgs(["--target", "prod", "--subset", "0"])).toThrow("--subset");
    expect(() => parseArgs(["--target", "prod", "--max-usd", "free"])).toThrow("--max-usd");
    expect(() => parseArgs(["--target", "prod", "--pace-ms", "5000"])).toThrow("--pace-ms");
    expect(() => parseArgs(["--target", "prod", "--fast"])).toThrow("Unknown option");
    expect(() => parseArgs(["--target", "local", "--api", "ftp://x"])).toThrow("--api");
    expect(parseArgs(["--help"]).help).toBe(true);
  });
});

describe("selectItems", () => {
  const all = [...items("a", 3), ...items("b", 2)];
  it("filters by id, then takes the first N", () => {
    expect(selectItems(all, { only: [], subset: undefined })).toHaveLength(5);
    expect(selectItems(all, { only: ["b-1", "a-2"], subset: undefined }).map((i) => i.id)).toEqual([
      "a-2",
      "b-1",
    ]);
    expect(selectItems(all, { only: [], subset: 2 }).map((i) => i.id)).toEqual(["a-1", "a-2"]);
    expect(() => selectItems(all, { only: ["zz-9"], subset: undefined })).toThrow("zz-9");
  });
});

describe("planUsers", () => {
  it("splits 11 + 10 + 9 questions over 3 users, 10 each, documents kept together", () => {
    const contract = [
      ...items("contract.pdf", 6),
      goldenItem({
        id: "version-02",
        document: "contract.pdf",
        category: "version",
        versionStep: "v2",
      }),
      goldenItem({
        id: "version-01",
        document: "contract.pdf",
        category: "version",
        versionStep: "v1",
      }),
      goldenItem({
        id: "version-03",
        document: "contract.pdf",
        category: "version",
        versionStep: "v2",
      }),
    ];
    const plans = planUsers(
      [...items("annual-report", 11), ...contract, ...items("supplier-agreement", 10)],
      { users: 3, perUser: 10 },
    );
    expect(plans.map((p) => p.items.length)).toEqual([10, 10, 10]);
    expect(plans.map((p) => p.docs)).toEqual([
      ["annual-report"],
      ["annual-report", "contract.pdf"],
      ["supplier-agreement"],
    ]);
    expect(plans.map((p) => p.replace)).toEqual([[], ["contract.pdf"], []]);
    // Version 2 questions come last, after everything asked against version 1.
    expect(plans[1]?.items.slice(-2).map((i) => i.id)).toEqual(["version-02", "version-03"]);
    const ids = plans.flatMap((p) => p.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(30);
  });

  it("uses fewer users for a small run and refuses a run past the allowance", () => {
    const small = planUsers(items("annual-report", 4), { users: 3, perUser: 10 });
    expect(small).toHaveLength(1);
    expect(small[0]?.user).toBe(1);
    expect(() => planUsers(items("annual-report", 31), { users: 3, perUser: 10 })).toThrow(
      "do not fit",
    );
  });
});

describe("refusalOf", () => {
  it("reads the shared error body and Retry-After", () => {
    const body = {
      error: { code: "rate_limited", message: "Too many requests.", retryable: true },
    };
    expect(refusalOf(429, body, "17")).toEqual({
      status: 429,
      code: "rate_limited",
      message: "Too many requests.",
      pausedReason: null,
      retryAfterSeconds: 17,
    });
    const paused = {
      error: {
        code: "budget_reached",
        message: "Paused.",
        retryable: true,
        pausedReason: "daily_cap",
      },
    };
    expect(refusalOf(503, paused, null)).toMatchObject({
      code: "budget_reached",
      pausedReason: "daily_cap",
      retryAfterSeconds: null,
    });
    expect(refusalOf(502, "<html>bad gateway</html>", "soon")).toEqual({
      status: 502,
      code: null,
      message: null,
      pausedReason: null,
      retryAfterSeconds: null,
    });
  });
});

describe("testEmail", () => {
  it("uses the reserved .invalid domain", () => {
    expect(testEmail("20261210t083012z", 2)).toBe("eval-20261210t083012z-2@sourcelens.invalid");
  });
});
