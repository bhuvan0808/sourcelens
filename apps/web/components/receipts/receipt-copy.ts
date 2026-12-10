import type { Receipt, ReceiptCounts } from "@sourcelens/shared";

import { pluralize } from "@/lib/format";

/**
 * Every passage is embedded by Workers AI, so every receipt names it (DECISIONS.md 8.11). Worded
 * as on the privacy page's example receipt (components/marketing/receipt-specimen.tsx).
 */
const EMBEDDINGS_RECIPIENT = "Cloudflare Workers AI (every passage, zero retention)";

function recipientName({ provider, upstream }: ReceiptCounts["recipients"][number]): string {
  switch (provider) {
    case "openrouter":
      return upstream ? `${upstream}, through OpenRouter` : "A provider reached through OpenRouter";
    case "openrouter_free":
      return upstream ? `${upstream}, through OpenRouter (free model)` : "OpenRouter free models";
    case "groq":
      return "Groq (free tier)";
    case "gemini":
      return "Google Gemini API free tier";
  }
}

/**
 * The companies that received text from what was deleted (DECISIONS.md 8.11): each model provider
 * the API recorded, such as "OpenAI, through OpenRouter", then Workers AI, always. Company names
 * only, never content.
 */
export function recipientLines(counts: ReceiptCounts): string[] {
  return [...new Set([...counts.recipients.map(recipientName), EMBEDDINGS_RECIPIENT])];
}

/** The heading over the recipients. */
export function recipientsHeading(kind: Receipt["kind"]): string {
  return kind === "account"
    ? "Text from your documents was sent to"
    : "Text from this document was sent to";
}

/** A pending receipt is fetched again this often until it completes. */
export const RECEIPT_POLL_MS = 3000;

/** A deletion still pending after this long gets a note that the purge keeps retrying. */
export const LONG_PENDING_MS = 5 * 60 * 1000;

export function kindLabel(kind: Receipt["kind"]): string {
  return kind === "account" ? "Account deletion" : "Document deletion";
}

/** "3F2A9C1E": the start of the receipt's id, as a slip number. The full id is on the receipt. */
export function receiptNumber(id: string): string {
  return id.replace(/-/g, "").slice(0, 8).toUpperCase();
}

/** Conversations are listed for an account deletion, and for a document only when some went. */
function showsConversations(counts: ReceiptCounts, kind: Receipt["kind"]): boolean {
  return kind === "account" || counts.conversations > 0;
}

/**
 * "1 file in 2 versions, 214 pages, 538 passages, 6 saved answers" (IMPLEMENTATION.md 9.2).
 * Counts only: a receipt never names a document or quotes it.
 */
export function receiptSummary(counts: ReceiptCounts, kind: Receipt["kind"]): string {
  const parts = [
    `${pluralize(counts.files, "file")} in ${pluralize(counts.versions, "version")}`,
    pluralize(counts.pages, "page"),
    pluralize(counts.passages, "passage"),
    pluralize(counts.savedAnswers, "saved answer"),
  ];
  if (showsConversations(counts, kind)) {
    parts.push(pluralize(counts.conversations, "conversation"));
  }
  return parts.join(", ");
}

export interface CountLine {
  label: string;
  value: number;
}

/** The itemised lines of a receipt, in the order of the summary sentence. */
export function countLines(counts: ReceiptCounts, kind: Receipt["kind"]): CountLine[] {
  const lines: CountLine[] = [
    { label: "Files", value: counts.files },
    { label: "Versions", value: counts.versions },
    { label: "Pages", value: counts.pages },
    { label: "Passages", value: counts.passages },
    { label: "Saved answers", value: counts.savedAnswers },
  ];
  if (showsConversations(counts, kind)) {
    lines.push({ label: "Conversations", value: counts.conversations });
  }
  return lines;
}

/** True when a deletion has been pending for longer than usual at `now` (milliseconds). */
export function isLongPending(receipt: Receipt, now: number): boolean {
  if (receipt.status !== "pending") return false;
  const requested = Date.parse(receipt.requestedAt);
  return Number.isFinite(requested) && now - requested > LONG_PENDING_MS;
}
