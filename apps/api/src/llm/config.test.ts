import { describe, expect, it } from "vitest";
import { buildLlmConfig } from "./config.js";
import { buildSlots, familyOf, openrouterPrivacy } from "./models.js";

describe("llm config (section 12)", () => {
  it("defaults", () => {
    const c = buildLlmConfig({});
    expect(c.geminiFreeEnabled).toBe(true);
    expect(c.groqZdrConfirmed).toBe(false);
    expect(c.dailyBudgetUsd).toBe(1);
    expect(c.models.orJudge).toBe("google/gemini-4-hydrogen");
    expect(c.orRequireDeny).toBe(true);
  });
  it("AI_MOCK and its hooks are off in production; the geo override is ignored there", () => {
    const prod = buildLlmConfig({
      NODE_ENV: "production",
      AI_MOCK: "1",
      FREE_TIER_GEO_OVERRIDE: "us",
      OR_REQUIRE_DENY: "false",
    });
    expect([prod.aiMock, prod.mockHooks, prod.geoOverride, prod.orRequireDeny]).toEqual([
      false,
      false,
      null,
      true,
    ]);
    const preview = buildLlmConfig({ NODE_ENV: "production", VERCEL_ENV: "preview", AI_MOCK: "1" });
    expect(preview.mockHooks).toBe(false);
    const test = buildLlmConfig({ NODE_ENV: "test", AI_MOCK: "1", FREE_TIER_GEO_OVERRIDE: "us" });
    expect([test.aiMock, test.mockHooks, test.geoOverride]).toEqual([true, true, "US"]);
  });
  it("GEMINI_FREE_ENABLED=false", () => {
    expect(buildLlmConfig({ GEMINI_FREE_ENABLED: "false" }).geminiFreeEnabled).toBe(false);
  });
  it("a configured model that matches no family fails", () => {
    expect(() => buildSlots(buildLlmConfig({ OR_WRITER_MODEL: "mystery/model-x" }))).toThrow(
      /family/,
    );
  });
  it("Groq privacy follows GROQ_ZDR_CONFIRMED", () => {
    const zdr = buildSlots(buildLlmConfig({ GROQ_ZDR_CONFIRMED: "true" }));
    expect(zdr.find((s) => s.id === "groq-writer")?.privacy).toBe("zdr");
    const def = buildSlots(buildLlmConfig({}));
    expect(def.find((s) => s.id === "groq-writer")?.privacy).toBe("retained");
  });
});

describe("families and the privacy map (3.1; day-1 5.2, 5.15)", () => {
  it("maps every day-1 reported ID", () => {
    expect(
      [
        "openai/gpt-6-luna",
        "anthropic/claude-haiku-5.5",
        "google/gemini-4-hydrogen",
        "google/gemini-3.1-flash-lite",
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "openai/gpt-oss-20b",
        "openai/gpt-oss-120b",
        "qwen/qwen3.8-27b",
        "meta/muse-ember-1.1:free",
      ].map(familyOf),
    ).toEqual([
      "openai",
      "anthropic",
      "google",
      "google",
      "google",
      "google",
      "openai",
      "openai",
      "alibaba",
      "meta",
    ]);
    expect(familyOf("nothing-known")).toBeNull();
  });
  it("keys the class on model and upstream", () => {
    expect(openrouterPrivacy("openai/gpt-6-luna", "OpenAI")).toBe("safety_retention");
    expect(openrouterPrivacy("openai/gpt-6-luna", "Azure")).toBe("zdr");
    expect(openrouterPrivacy("anthropic/claude-haiku-5.5", "Google")).toBe("zdr");
    expect(openrouterPrivacy("google/gemini-4-hydrogen", "Google")).toBe("safety_retention");
    expect(openrouterPrivacy("anthropic/claude-haiku-5.5", "Amazon Bedrock")).toBe(
      "safety_retention",
    );
    expect(openrouterPrivacy("anthropic/claude-haiku-5.5", null)).toBe("safety_retention");
  });
});
