import { log } from "../lib/log.js";
import { modelScope } from "./models.js";
import { type LlmStore, llmStore } from "./store.js";
import type { SlotSpec } from "./types.js";

// Quality breaker (docs/DECISIONS.md 3.6): after 3 consecutive runs in which a free writer's
// output kept no sentence because Layer 1 failed, its model circuit opens for 10 minutes as
// `config` with reason `quality`. C3 calls reportWriterQuality after Layer 1 for every free
// writer result. Counts are per instance (in memory); the circuit itself is shared.

const THRESHOLD = 3;
const OPEN_MS = 10 * 60_000;
const streaks = new Map<string, number>();

export async function reportWriterQuality(
  slot: SlotSpec,
  keptAnySentence: boolean,
  store: LlmStore = llmStore(),
  now: number = Date.now(),
): Promise<boolean> {
  if (slot.tier !== "free") return false;
  if (keptAnySentence) {
    streaks.delete(slot.id);
    return false;
  }
  const n = (streaks.get(slot.id) ?? 0) + 1;
  if (n < THRESHOLD) {
    streaks.set(slot.id, n);
    return false;
  }
  streaks.delete(slot.id);
  await store.open(modelScope(slot), "config", new Date(now + OPEN_MS)).catch(() => undefined);
  log.warn("llm.quality_breaker", { slot: slot.id, reason: "quality" });
  return true;
}

/** Test hook. */
export function resetQualityForTests(): void {
  streaks.clear();
}
