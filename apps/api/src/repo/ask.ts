// Owner-scoped counters and reads for the /ask guard. consumeUsage uses the secret key (a
// repository module, invariant 3) and always names the owner from the verified token (invariant 1);
// the reads go through the caller's RLS client.

import type { HistoryTurn } from "../answer/types.js";
import type { Db } from "../db/clients.js";
import { adminClient } from "../db/clients.js";
import type { ConsentProfile } from "../llm/eligibility.js";

export type UsageMetric = "questions" | "paid_questions";

/** consume_usage (8.10): false when the daily limit would be passed. */
export async function consumeUsage(
  ownerId: string,
  metric: UsageMetric,
  limit: number,
): Promise<boolean> {
  const { data, error } = await adminClient().rpc("consume_usage", {
    p_owner_id: ownerId,
    p_metric: metric,
    p_amount: 1,
    p_limit: limit,
  });
  if (error) throw error;
  return data !== null && data !== undefined;
}

/** The caller's consent columns, read through RLS. */
export async function readConsent(db: Db, ownerId: string): Promise<ConsentProfile | null> {
  const { data, error } = await db
    .from("profiles")
    .select(
      "allow_free_fallback, free_fallback_consent_version, age_confirmed_at, allow_gemini_free, gemini_consent_version",
    )
    .eq("id", ownerId)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/** True when the conversation is the caller's (RLS). */
export async function ownsConversation(db: Db, conversationId: string): Promise<boolean> {
  const { data, error } = await db
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** The last 6 turns, oldest first, as plain text for the planner (10.9). */
export async function recentTurns(db: Db, conversationId: string): Promise<HistoryTurn[]> {
  const { data, error } = await db
    .from("messages")
    .select("question, answer, status, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(6);
  if (error) throw error;
  return (data ?? []).reverse().map((m) => {
    const segments = (m.answer as { segments?: { text?: unknown }[] } | null)?.segments ?? [];
    const answer = segments
      .map((s) => (typeof s.text === "string" ? s.text : ""))
      .join(" ")
      .trim();
    return { question: m.question, answer };
  });
}
