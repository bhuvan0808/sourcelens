import { describe, expect, it } from "vitest";
import { buildLlmConfig } from "./config.js";
import { buildSlots } from "./models.js";
import { reportWriterQuality, resetQualityForTests } from "./quality.js";
import { memoryStore } from "./store.js";

const slots = buildSlots(buildLlmConfig({}));
const groq = slots.find((s) => s.id === "groq-writer");
const paid = slots.find((s) => s.id === "or-writer");

describe("quality breaker (3.6)", () => {
  it("opens the model circuit after 3 consecutive empty free-writer runs", async () => {
    if (!groq) throw new Error("groq-writer");
    resetQualityForTests();
    const store = memoryStore();
    expect(await reportWriterQuality(groq, false, store)).toBe(false);
    expect(await reportWriterQuality(groq, false, store)).toBe(false);
    expect(await reportWriterQuality(groq, false, store)).toBe(true);
    expect(await store.isOpen("model:groq:openai/gpt-oss-120b")).toBe(true);
    expect(store.circuits.get("model:groq:openai/gpt-oss-120b")?.reason).toBe("config");
  });
  it("a kept sentence resets the streak; paid writers never trip it", async () => {
    if (!groq || !paid) throw new Error("slots");
    resetQualityForTests();
    const store = memoryStore();
    await reportWriterQuality(groq, false, store);
    await reportWriterQuality(groq, false, store);
    await reportWriterQuality(groq, true, store);
    expect(await reportWriterQuality(groq, false, store)).toBe(false);
    for (let i = 0; i < 5; i++) expect(await reportWriterQuality(paid, false, store)).toBe(false);
    expect(store.circuits.size).toBe(0);
  });
});
