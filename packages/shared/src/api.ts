// REST payloads exchanged between apps/web and apps/api. One source of truth: both sides parse with these schemas.
import { z } from "zod";
import { SourceKind } from "./imports.js";
import { QUESTION_MAX_CHARS } from "./limits.js";

// ---------- Errors ----------

export const ErrorCode = z.enum([
  "invalid_input",
  "unauthorized",
  "not_found",
  "conflict",
  "too_large",
  "unsupported_type",
  "rate_limited",
  "quota_exceeded",
  "upload_paused",
  "budget_reached",
  "fallback_consent_required",
  "provider_unavailable",
  "deadline_exceeded",
  "internal",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** Why paid answering is paused (docs/DECISIONS.md 3.7). Set on 409 fallback_consent_required and 503 budget_reached. */
export const PausedReason = z.enum(["daily_cap", "floor", "disabled", "user_quota"]);
export type PausedReason = z.infer<typeof PausedReason>;

export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    retryable: z.boolean(),
    pausedReason: PausedReason.optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

// ---------- Geometry and citations ----------

/** A rectangle in percentages (0..100) of the page's rotated viewport at scale 1, top-left origin. */
export const Rect = z.object({
  page: z.number().int().positive(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
});
export type Rect = z.infer<typeof Rect>;

export const Citation = z.object({
  /** Display number shown in the answer, starting at 1. */
  n: z.number().int().positive(),
  documentId: z.uuid(),
  versionId: z.uuid(),
  versionNo: z.number().int().positive(),
  documentTitle: z.string(),
  chunkId: z.uuid(),
  page: z.number().int().positive(),
  /** The verified verbatim quote from the passage. Resolved from the database, never from model output alone. */
  quote: z.string(),
  /** UTF-16 offsets of the quote in the passage text. */
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  /** How the quote was matched to the passage (evidence module). */
  matchKind: z.enum(["exact", "fuzzy", "unit"]),
  rects: z.array(Rect),
  /** Present on saved answers whose source changed after the answer was written. */
  stale: z
    .object({ reason: z.enum(["replaced", "deleted"]), at: z.iso.datetime().nullable() })
    .optional(),
});
export type Citation = z.infer<typeof Citation>;

export const Segment = z.object({
  text: z.string(),
  /** Citation display numbers (`Citation.n`) supporting this segment. No citation, no sentence (invariant 7). */
  citations: z.array(z.number().int().positive()).min(1),
  verdict: z.literal("supported"),
});
export type Segment = z.infer<typeof Segment>;

export const ModelProvider = z.enum(["openrouter", "gemini", "groq", "openrouter_free"]);
export type ModelProvider = z.infer<typeof ModelProvider>;

export const ModelRef = z.object({ provider: ModelProvider, model: z.string() });
export type ModelRef = z.infer<typeof ModelRef>;

/** Privacy class of the endpoint that served a call, weakest first: may_train, retained, safety_retention, zdr. */
export const PrivacyClass = z.enum(["zdr", "safety_retention", "retained", "may_train"]);
export type PrivacyClass = z.infer<typeof PrivacyClass>;

export const Provenance = z.object({
  writer: ModelRef,
  judge: ModelRef,
  /** "fallback" when a free-tier provider wrote or checked the answer. */
  tier: z.enum(["primary", "fallback"]),
  /** The weakest privacy class among the calls that wrote and checked the answer. */
  privacy: PrivacyClass,
});
export type Provenance = z.infer<typeof Provenance>;

export const Notice = z.discriminatedUnion("code", [
  z.object({ code: z.literal("statements_removed"), count: z.number().int().positive() }),
  z.object({ code: z.literal("low_confidence_table"), page: z.number().int().positive() }),
  z.object({ code: z.literal("documents_disagree") }),
  z.object({ code: z.literal("fallback_provider"), provider: ModelProvider }),
  z.object({ code: z.literal("keyword_only_search") }),
]);
export type Notice = z.infer<typeof Notice>;

export const Answer = z.object({
  messageId: z.uuid(),
  conversationId: z.uuid(),
  segments: z.array(Segment),
  citations: z.array(Citation),
  removedCount: z.number().int().nonnegative(),
  notices: z.array(Notice),
  provenance: Provenance,
});
export type Answer = z.infer<typeof Answer>;

export const ClosestPassage = z.object({
  documentId: z.uuid(),
  versionId: z.uuid(),
  documentTitle: z.string(),
  page: z.number().int().positive(),
  excerpt: z.string(),
  rects: z.array(Rect),
});
export type ClosestPassage = z.infer<typeof ClosestPassage>;

export const AbstainReason = z.enum([
  "not_found",
  "insufficient_evidence",
  "refused",
  "documents_changed",
  "no_documents",
  "not_verified",
]);
export type AbstainReason = z.infer<typeof AbstainReason>;

export const Abstention = z.object({
  messageId: z.uuid(),
  conversationId: z.uuid(),
  reason: AbstainReason,
  message: z.string(),
  closest: z.array(ClosestPassage),
});
export type Abstention = z.infer<typeof Abstention>;

// ---------- Documents and versions ----------

export const DocumentStatus = z.enum(["active", "deleting"]);
export const VersionStatus = z.enum([
  "uploading",
  "queued",
  "processing",
  "ready",
  "failed",
  "superseded",
  "purged",
]);
export type VersionStatus = z.infer<typeof VersionStatus>;

export const Coverage = z.object({
  pagesTotal: z.number().int().nonnegative(),
  pagesWithText: z.number().int().nonnegative(),
  tablePages: z.array(z.number().int().positive()),
  lowConfidenceTablePages: z.array(z.number().int().positive()),
  scannedPages: z.array(z.number().int().positive()),
  emptyPages: z.array(z.number().int().positive()),
  /** Pages whose text reads like instructions to an AI (user need 5). Computed by code at ingest. */
  instructionPages: z.array(z.number().int().positive()),
  /** Passages indexed for keyword search only (no embedding). */
  keywordOnlyPassages: z.number().int().nonnegative(),
});
export type Coverage = z.infer<typeof Coverage>;

export const IngestProgress = z.object({
  stage: z.enum(["validate", "parse", "chunk", "embed", "publish", "brief"]),
  pagesDone: z.number().int().nonnegative(),
  pagesTotal: z.number().int().nonnegative().nullable(),
  waitingUntil: z.iso.datetime().nullable(),
  waitReason: z.enum(["embedding_quota", "daily_pages", "queue"]).nullable(),
});
export type IngestProgress = z.infer<typeof IngestProgress>;

export const VersionSummary = z.object({
  id: z.uuid(),
  versionNo: z.number().int().positive(),
  status: VersionStatus,
  fileName: z.string(),
  byteSize: z.number().int().nonnegative(),
  pageCount: z.number().int().nonnegative().nullable(),
  createdAt: z.iso.datetime(),
  publishedAt: z.iso.datetime().nullable(),
  progress: IngestProgress.nullable(),
  coverage: Coverage.nullable(),
  /** Machine-readable failure reason, for example "encrypted_pdf", "no_text", "too_many_pages". */
  errorCode: z.string().nullable(),
});
export type VersionSummary = z.infer<typeof VersionSummary>;

export const DocumentSummary = z.object({
  id: z.uuid(),
  title: z.string(),
  status: DocumentStatus,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** The published version that answers questions; null until the first version is ready. */
  activeVersion: VersionSummary.nullable(),
  /** A first upload or a replacement that is still uploading, indexing or failed. */
  pendingVersion: VersionSummary.nullable(),
  isSample: z.boolean(),
  /** Where the document came from; every source is stored and shown as a PDF. */
  sourceKind: SourceKind,
  /** The public address of a web page or video; null for files and pasted text. */
  sourceUrl: z.string().nullable(),
  /** The caller's folder this document is filed in, or null. */
  folderId: z.uuid().nullable(),
});
export type DocumentSummary = z.infer<typeof DocumentSummary>;

export const CitedStatement = z.object({ text: z.string(), citations: z.array(Citation) });
export type CitedStatement = z.infer<typeof CitedStatement>;

export const BriefFlag = z.object({
  kind: z.enum(["scanned_pages", "low_confidence_tables", "instructions_to_ai"]),
  pages: z.array(z.number().int().positive()),
  message: z.string(),
});
export type BriefFlag = z.infer<typeof BriefFlag>;

export const Brief = z.object({
  status: z.enum(["pending", "ready", "failed", "skipped"]),
  summary: z.array(CitedStatement),
  keyFacts: z.array(CitedStatement),
  suggestedQuestions: z.array(z.string()),
  flags: z.array(BriefFlag),
  /** Writer and judge of the brief; null until it is written. */
  provenance: Provenance.nullable(),
});
export type Brief = z.infer<typeof Brief>;

export const DocumentDetail = DocumentSummary.extend({
  versions: z.array(VersionSummary),
  brief: Brief.nullable(),
});
export type DocumentDetail = z.infer<typeof DocumentDetail>;

export const CreateUploadRequest = z.object({
  fileName: z.string().min(1).max(255),
  title: z.string().min(1).max(200).optional(),
  byteSize: z.number().int().positive(),
  contentType: z.literal("application/pdf"),
});
export type CreateUploadRequest = z.infer<typeof CreateUploadRequest>;

export const SignedUpload = z.object({
  bucket: z.string(),
  path: z.string(),
  token: z.string(),
  signedUrl: z.url(),
});
export type SignedUpload = z.infer<typeof SignedUpload>;

export const CreateUploadResponse = z.object({
  documentId: z.uuid(),
  versionId: z.uuid(),
  versionNo: z.number().int().positive(),
  upload: SignedUpload,
});
export type CreateUploadResponse = z.infer<typeof CreateUploadResponse>;

export const CompleteUploadResponse = z.object({
  /** "identical" when the bytes match the active version; nothing is re-indexed. */
  outcome: z.enum(["queued", "identical"]),
  version: VersionSummary,
});
export type CompleteUploadResponse = z.infer<typeof CompleteUploadResponse>;

export const DeleteResponse = z.object({ receiptId: z.uuid() });
export type DeleteResponse = z.infer<typeof DeleteResponse>;

// ---------- Asking and conversations ----------

export const AskRequest = z.object({
  question: z.string().trim().min(1).max(QUESTION_MAX_CHARS),
  conversationId: z.uuid().optional(),
  /** Restrict the search to these documents; omitted or empty means all of the caller's documents. */
  documentIds: z.array(z.uuid()).max(20).optional(),
});
export type AskRequest = z.infer<typeof AskRequest>;

export const Turn = z.object({
  id: z.uuid(),
  question: z.string(),
  createdAt: z.iso.datetime(),
  status: z.enum(["answered", "abstained", "failed"]),
  answer: Answer.nullable(),
  abstention: Abstention.nullable(),
});
export type Turn = z.infer<typeof Turn>;

export const ConversationSummary = z.object({
  id: z.uuid(),
  title: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  documentIds: z.array(z.uuid()),
});
export type ConversationSummary = z.infer<typeof ConversationSummary>;

export const ConversationDetail = ConversationSummary.extend({ turns: z.array(Turn) });
export type ConversationDetail = z.infer<typeof ConversationDetail>;

// ---------- Receipts, usage, settings ----------

export const ReceiptCounts = z.object({
  files: z.number().int().nonnegative(),
  versions: z.number().int().nonnegative(),
  pages: z.number().int().nonnegative(),
  passages: z.number().int().nonnegative(),
  savedAnswers: z.number().int().nonnegative(),
  conversations: z.number().int().nonnegative(),
  /** Companies that received excerpts of the document (DECISIONS 8.11). */
  recipients: z.array(z.object({ provider: ModelProvider, upstream: z.string().nullable() })),
});
export type ReceiptCounts = z.infer<typeof ReceiptCounts>;

export const Receipt = z.object({
  id: z.uuid(),
  kind: z.enum(["document", "account"]),
  status: z.enum(["pending", "complete"]),
  requestedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  counts: ReceiptCounts.nullable(),
});
export type Receipt = z.infer<typeof Receipt>;

export const BudgetState = z.enum(["ok", "primary_exhausted", "all_exhausted"]);
export type BudgetState = z.infer<typeof BudgetState>;

export const Usage = z.object({
  date: z.string(),
  isGuest: z.boolean(),
  questionsUsed: z.number().int().nonnegative(),
  questionsLimit: z.number().int().nonnegative(),
  documents: z.number().int().nonnegative(),
  documentsLimit: z.number().int().nonnegative(),
  storageBytes: z.number().int().nonnegative(),
  storageLimit: z.number().int().nonnegative(),
  paidQuestionsUsed: z.number().int().nonnegative(),
  paidQuestionsLimit: z.number().int().nonnegative(),
  freeAnswersUsed: z.number().int().nonnegative(),
  freeAnswersLimit: z.number().int().nonnegative(),
  pagesIngestedToday: z.number().int().nonnegative(),
  pagesPerDayLimit: z.number().int().nonnegative(),
  briefsUsed: z.number().int().nonnegative(),
  briefsLimit: z.number().int().nonnegative(),
  budget: z.object({
    state: BudgetState,
    fallbackAllowed: z.boolean(),
    pausedReason: PausedReason.nullable(),
  }),
  uploadsPaused: z.boolean(),
});
export type Usage = z.infer<typeof Usage>;

export const Settings = z.object({
  /** The user agreed that free fallback models, whose providers may keep or review content, can answer. */
  allowFreeFallback: z.boolean(),
  consentVersion: z.string().nullable(),
  consentAt: z.iso.datetime().nullable(),
  /** Read-only: the base consent version the server renders now. */
  currentConsentVersion: z.string(),
  allowGeminiFree: z.boolean(),
  geminiConsentAt: z.iso.datetime().nullable(),
  /** Read-only: Gemini's free tier is offered in the caller's country. */
  geminiAvailable: z.boolean(),
});
export type Settings = z.infer<typeof Settings>;

/**
 * PATCH /settings. `consentVersion` and `ageConfirmed` are needed only when base consent is being
 * given or renewed (the stored consent is missing, has no age confirmation, or is for an older
 * text); while it is current they are ignored and its date does not change.
 * `geminiConsentVersion` is needed only when Gemini goes from off to on.
 */
export const UpdateSettingsRequest = z.object({
  allowFreeFallback: z.boolean(),
  consentVersion: z.string().max(100).optional(),
  ageConfirmed: z.boolean().optional(),
  allowGeminiFree: z.boolean().optional(),
  geminiConsentVersion: z.string().max(100).optional(),
});
export type UpdateSettingsRequest = z.infer<typeof UpdateSettingsRequest>;

export const DeleteAccountRequest = z.object({ confirm: z.literal("delete my account") });
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequest>;

// ---------- Lists, files, samples ----------

export const DocumentList = z.object({ documents: z.array(DocumentSummary) });
export type DocumentList = z.infer<typeof DocumentList>;

export const ConversationList = z.object({ conversations: z.array(ConversationSummary) });
export type ConversationList = z.infer<typeof ConversationList>;

export const ReceiptList = z.object({ receipts: z.array(Receipt) });
export type ReceiptList = z.infer<typeof ReceiptList>;

/** A short-lived signed URL for the active version's PDF. Never log or persist it. */
export const FileUrl = z.object({
  versionId: z.uuid(),
  url: z.url(),
  expiresAt: z.iso.datetime(),
});
export type FileUrl = z.infer<typeof FileUrl>;

/** Built-in sample documents copied into the caller's workspace and indexed like an upload. */
export const SampleResponse = z.object({ documentIds: z.array(z.uuid()) });
export type SampleResponse = z.infer<typeof SampleResponse>;
