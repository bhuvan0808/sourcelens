import { Receipt, ReceiptCounts } from "@sourcelens/shared";
import type { Db } from "../db/clients.js";
import type { Tables } from "../db/types.js";
import { toIso, toIsoOrNull } from "./conversation-dto.js";

export type ReceiptRow = Pick<
  Tables<"deletion_receipts">,
  "id" | "kind" | "status" | "counts" | "requested_at" | "completed_at"
>;

const COLUMNS = "id, kind, status, counts, requested_at, completed_at";

/** Newest receipts returned by the list. Older ones stay reachable by id. */
export const RECEIPT_LIST_LIMIT = 200;

/** Shared field name, and the snake_case spelling a purge job might store instead. */
const COUNT_FIELDS = [
  ["files", "files"],
  ["versions", "versions"],
  ["pages", "pages"],
  ["passages", "passages"],
  ["savedAnswers", "saved_answers"],
  ["conversations", "conversations"],
] as const;

/**
 * Reads the counts a purge job stored. A field the job did not record counts as zero; anything
 * that is not a non-negative whole number makes the counts unknown (null) rather than wrong.
 */
export function toReceiptCounts(raw: unknown): ReceiptCounts | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const stored = raw as Record<string, unknown>;
  const counts: Record<string, unknown> = {};
  for (const [field, alias] of COUNT_FIELDS) {
    const value = stored[field] ?? stored[alias] ?? 0;
    const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) return null;
    counts[field] = n;
  }
  // The companies that received excerpts (DECISIONS.md 8.11), read from model_usage by the purge.
  // A purge that called no model records none. A malformed list makes the counts unknown.
  const recipients = ReceiptCounts.shape.recipients.safeParse(stored.recipients ?? []);
  if (!recipients.success) return null;
  const seen = new Set<string>();
  counts.recipients = recipients.data.filter((r) => {
    const key = `${r.provider}\u0000${r.upstream ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return ReceiptCounts.parse(counts);
}

/** A receipt as the browser receives it. Counts stay null until the purge has completed. */
export function toReceipt(row: ReceiptRow): Receipt {
  const status = Receipt.shape.status.parse(row.status);
  return {
    id: row.id,
    kind: Receipt.shape.kind.parse(row.kind),
    status,
    requestedAt: toIso(row.requested_at),
    completedAt: toIsoOrNull(row.completed_at),
    counts: status === "complete" ? toReceiptCounts(row.counts) : null,
  };
}

/** The caller's deletion receipts, newest first. Request-scoped client: RLS applies. */
export async function listReceipts(db: Db): Promise<Receipt[]> {
  const { data, error } = await db
    .from("deletion_receipts")
    .select(COLUMNS)
    .order("requested_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(RECEIPT_LIST_LIMIT);
  if (error) throw error;
  return (data ?? []).map(toReceipt);
}

/** One receipt, or null when the caller cannot see it. Request-scoped client: RLS applies. */
export async function getReceipt(db: Db, receiptId: string): Promise<Receipt | null> {
  const { data, error } = await db
    .from("deletion_receipts")
    .select(COLUMNS)
    .eq("id", receiptId)
    .maybeSingle();
  if (error) throw error;
  return data ? toReceipt(data) : null;
}
