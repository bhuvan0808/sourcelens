// Purge jobs (IMPLEMENTATION.md 9.1 to 9.3, DECISIONS.md 7.2, 8.7 and 8.11; CLAUDE.md invariant 14).
// Access was revoked when the job was queued (start_document_deletion, start_account_deletion and
// publish_version are single transactions). These handlers then remove the data.
//
// Every handler is idempotent and resumable: each step deletes what is still there, so a retry or
// the next slice simply carries on. Receipt counts are measured once, before anything is deleted,
// and stored on the pending receipt, so an interrupted purge still reports what it removed.
// The secret key is used throughout; every statement filters by the job's owner_id (invariant 3).
// model_usage has no owner column (8.7); it is reached only through a document id that was first
// confirmed to belong to the owner.
import { ModelProvider } from "@sourcelens/shared";
import { adminClient } from "../db/clients.js";
import type { Json } from "../db/types.js";
import {
  JobError,
  type JobKind,
  type JobRow,
  type SliceContext,
  type StepHandler,
} from "../jobs/types.js";
import { log } from "../lib/log.js";

const BUCKET = "documents";

/** No new purge step starts with less than this left before stopAt. Each step is one statement. */
export const PURGE_MARGIN_MS = 5_000;

/** Rows handled per statement where a step works in batches. */
export const PURGE_BATCH = 200;

/** Receipt counts in the DECISIONS.md 9.3 `ReceiptCounts` shape (with `recipients`, 8.11). */
export interface PurgeCounts {
  files: number;
  versions: number;
  pages: number;
  passages: number;
  savedAnswers: number;
  conversations: number;
  recipients: { provider: ModelProvider; upstream: string | null }[];
}

type Step = "done" | "yield";

function outOfTime(ctx: SliceContext): boolean {
  return ctx.signal.aborted || Date.now() >= ctx.stopAt - PURGE_MARGIN_MS;
}

function requireOwner(job: JobRow): string {
  if (!job.owner_id) throw new JobError("purge_without_owner", true);
  return job.owner_id;
}

function cursorReceiptId(job: JobRow): string | null {
  const value = job.cursor?.receiptId;
  return typeof value === "string" && value.length > 0 ? value : null;
}

// ---------------------------------------------------------------------------
// Counting (before anything is deleted)
// ---------------------------------------------------------------------------

async function countRows(
  table: "document_versions" | "pages" | "chunks",
  ownerId: string,
  documentId: string,
): Promise<number> {
  const { count, error } = await adminClient()
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("document_id", documentId);
  if (error) throw error;
  return count ?? 0;
}

/** Ids of the owner's messages that cite (or show passages of) the document. */
async function citingMessageIds(ownerId: string, documentId: string): Promise<Set<string>> {
  const ids = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await adminClient()
      .from("message_sources")
      .select("message_id")
      .eq("owner_id", ownerId)
      .eq("document_id", documentId)
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    for (const row of data ?? []) ids.add(row.message_id);
    if ((data ?? []).length < 1000) return ids;
  }
}

/** Files under a folder of the owner's storage (direct children; folders are skipped). */
async function listFiles(prefix: string): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await adminClient()
      .storage.from(BUCKET)
      .list(prefix, { limit: 1000, offset });
    if (error) throw error;
    for (const entry of data ?? []) {
      if (entry.id !== null) paths.push(`${prefix}/${entry.name}`);
    }
    if ((data ?? []).length < 1000) return paths;
  }
}

/** Sub-folders directly under a prefix (Storage lists folders as entries without an id). */
async function listFolders(prefix: string): Promise<string[]> {
  const { data, error } = await adminClient().storage.from(BUCKET).list(prefix, { limit: 1000 });
  if (error) throw error;
  return (data ?? []).filter((e) => e.id === null).map((e) => `${prefix}/${e.name}`);
}

/** The companies that received excerpts of these documents (8.7, 8.11), without duplicates. */
async function recipientsOf(documentIds: string[]): Promise<PurgeCounts["recipients"]> {
  if (documentIds.length === 0) return [];
  const seen = new Map<string, PurgeCounts["recipients"][number]>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await adminClient()
      .from("model_usage")
      .select("id, provider, upstream")
      .overlaps("document_ids", documentIds)
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    const rows = data ?? [];
    for (const row of rows) {
      const provider = ModelProvider.safeParse(row.provider);
      if (!provider.success) throw new JobError("unknown_provider_in_usage", false);
      const upstream = row.upstream ?? null;
      seen.set(`${provider.data}|${upstream ?? ""}`, { provider: provider.data, upstream });
    }
    if (rows.length < 1000) break;
  }
  return [...seen.values()].sort((a, b) =>
    `${a.provider}|${a.upstream ?? ""}`.localeCompare(`${b.provider}|${b.upstream ?? ""}`),
  );
}

/** What deleting one document removes. `conversations` is 0: conversations stay, minus answers. */
export async function countDocument(ownerId: string, documentId: string): Promise<PurgeCounts> {
  const [files, versions, pages, passages, messages, recipients] = await Promise.all([
    listFiles(`${ownerId}/${documentId}`),
    countRows("document_versions", ownerId, documentId),
    countRows("pages", ownerId, documentId),
    countRows("chunks", ownerId, documentId),
    citingMessageIds(ownerId, documentId),
    recipientsOf([documentId]),
  ]);
  return {
    files: files.length,
    versions,
    pages,
    passages,
    savedAnswers: messages.size,
    conversations: 0,
    recipients,
  };
}

async function ownerDocumentIds(ownerId: string): Promise<string[]> {
  const { data, error } = await adminClient()
    .from("documents")
    .select("id")
    .eq("owner_id", ownerId)
    .order("created_at");
  if (error) throw error;
  return (data ?? []).map((d) => d.id);
}

/** What deleting the whole account removes: every document, every file and every conversation. */
export async function countAccount(ownerId: string): Promise<PurgeCounts> {
  const documentIds = await ownerDocumentIds(ownerId);
  const files = await accountFiles(ownerId);
  const total: PurgeCounts = {
    files: files.length,
    versions: 0,
    pages: 0,
    passages: 0,
    savedAnswers: 0,
    conversations: 0,
    recipients: await recipientsOf(documentIds),
  };
  for (const documentId of documentIds) {
    const [versions, pages, passages] = await Promise.all([
      countRows("document_versions", ownerId, documentId),
      countRows("pages", ownerId, documentId),
      countRows("chunks", ownerId, documentId),
    ]);
    total.versions += versions;
    total.pages += pages;
    total.passages += passages;
  }
  const [messages, conversations] = await Promise.all([
    adminClient()
      .from("messages")
      .select("*", { count: "exact", head: true })
      .eq("owner_id", ownerId),
    adminClient()
      .from("conversations")
      .select("*", { count: "exact", head: true })
      .eq("owner_id", ownerId),
  ]);
  if (messages.error) throw messages.error;
  if (conversations.error) throw conversations.error;
  total.savedAnswers = messages.count ?? 0;
  total.conversations = conversations.count ?? 0;
  return total;
}

async function accountFiles(ownerId: string): Promise<string[]> {
  const files = await listFiles(ownerId);
  for (const folder of await listFolders(ownerId)) files.push(...(await listFiles(folder)));
  return files;
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

interface ReceiptState {
  id: string;
  status: string;
  counts: Json | null;
}

async function loadReceipt(ownerId: string, receiptId: string): Promise<ReceiptState | null> {
  const { data, error } = await adminClient()
    .from("deletion_receipts")
    .select("id, status, counts")
    .eq("owner_id", ownerId)
    .eq("id", receiptId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Stores the measured counts once; a later slice never overwrites them. */
async function recordCounts(ownerId: string, receiptId: string, counts: PurgeCounts) {
  const { error } = await adminClient()
    .from("deletion_receipts")
    .update({ counts: counts as unknown as Json })
    .eq("owner_id", ownerId)
    .eq("id", receiptId)
    .is("counts", null);
  if (error) throw error;
}

async function completeReceipt(ownerId: string, receiptId: string) {
  const { error } = await adminClient()
    .from("deletion_receipts")
    .update({ status: "complete", completed_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("id", receiptId)
    .eq("status", "pending");
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Removing one document's data (shared by the document and account purges)
// ---------------------------------------------------------------------------

/** Removes the owner's files; then lists again, so a file Storage kept is never reported gone. */
async function removeFiles(ownerId: string, folder: string): Promise<void> {
  if (!folder.startsWith(`${ownerId}/`) && folder !== ownerId) {
    throw new JobError("purge_path_outside_owner", true);
  }
  const paths = await listFiles(folder);
  if (paths.length === 0) return;
  const { error } = await adminClient().storage.from(BUCKET).remove(paths);
  if (error) throw error;
  if ((await listFiles(folder)).length > 0) throw new JobError("storage_not_empty", false);
}

async function deleteCitingMessages(ownerId: string, documentId: string, ctx: SliceContext) {
  for (;;) {
    const { data, error } = await adminClient()
      .from("message_sources")
      .select("message_id")
      .eq("owner_id", ownerId)
      .eq("document_id", documentId)
      .limit(PURGE_BATCH);
    if (error) throw error;
    const ids = [...new Set((data ?? []).map((r) => r.message_id))];
    if (ids.length === 0) return "done";
    const { error: deleteError } = await adminClient()
      .from("messages")
      .delete()
      .eq("owner_id", ownerId)
      .in("id", ids);
    if (deleteError) throw deleteError;
    if (outOfTime(ctx)) return "yield";
  }
}

/** Takes the document's id out of model_usage rows, after the receipt has read the recipients. */
async function forgetModelUsage(documentId: string, ctx: SliceContext): Promise<Step> {
  for (;;) {
    const { data, error } = await adminClient()
      .from("model_usage")
      .select("id, document_ids")
      .contains("document_ids", [documentId])
      .limit(PURGE_BATCH);
    if (error) throw error;
    const rows = data ?? [];
    if (rows.length === 0) return "done";
    for (const row of rows) {
      const { error: updateError } = await adminClient()
        .from("model_usage")
        .update({ document_ids: row.document_ids.filter((d) => d !== documentId) })
        .eq("id", row.id);
      if (updateError) throw updateError;
    }
    if (outOfTime(ctx)) return "yield";
  }
}

/** Removes the document's id from the scope of the owner's conversations. */
async function forgetConversationScope(ownerId: string, documentId: string): Promise<void> {
  const { data, error } = await adminClient()
    .from("conversations")
    .select("id, document_ids")
    .eq("owner_id", ownerId)
    .contains("document_ids", [documentId]);
  if (error) throw error;
  for (const row of data ?? []) {
    const { error: updateError } = await adminClient()
      .from("conversations")
      .update({ document_ids: row.document_ids.filter((d) => d !== documentId) })
      .eq("owner_id", ownerId)
      .eq("id", row.id);
    if (updateError) throw updateError;
  }
}

async function ownsDocument(ownerId: string, documentId: string): Promise<boolean> {
  const { data, error } = await adminClient()
    .from("documents")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

async function deleteByDocument(
  table: "chunks" | "pages" | "document_briefs",
  ownerId: string,
  documentId: string,
) {
  const { error } = await adminClient()
    .from(table)
    .delete()
    .eq("owner_id", ownerId)
    .eq("document_id", documentId);
  if (error) throw error;
}

/**
 * Removes everything of one document, in the order of IMPLEMENTATION.md 9.2: saved answers that
 * cited it, passages with their embeddings and layout, pages, the brief, the files, its jobs, its
 * id in model_usage and conversation scopes, then the version rows and the document row. Every
 * step deletes only what is left, so calling it again after "yield" or a crash carries on.
 */
export async function purgeDocumentData(
  ownerId: string,
  documentId: string,
  currentJobId: string,
  ctx: SliceContext,
): Promise<Step> {
  if ((await deleteCitingMessages(ownerId, documentId, ctx)) === "yield") return "yield";
  const tableSteps = ["chunks", "pages", "document_briefs"] as const;
  for (const table of tableSteps) {
    if (outOfTime(ctx)) return "yield";
    await deleteByDocument(table, ownerId, documentId);
  }
  if (outOfTime(ctx)) return "yield";
  await removeFiles(ownerId, `${ownerId}/${documentId}`);

  if (outOfTime(ctx)) return "yield";
  const { error: jobsError } = await adminClient()
    .from("jobs")
    .delete()
    .eq("owner_id", ownerId)
    .eq("document_id", documentId)
    .neq("id", currentJobId);
  if (jobsError) throw jobsError;

  if (outOfTime(ctx)) return "yield";
  // model_usage has no owner column, so it is touched only while the owner's document row proves
  // the id is theirs. The row is deleted after this step, so a resumed purge has nothing left here.
  if (await ownsDocument(ownerId, documentId)) {
    if ((await forgetModelUsage(documentId, ctx)) === "yield") return "yield";
  }
  await forgetConversationScope(ownerId, documentId);

  if (outOfTime(ctx)) return "yield";
  // Version rows go with the document row (foreign key cascade).
  const { error } = await adminClient()
    .from("documents")
    .delete()
    .eq("owner_id", ownerId)
    .eq("id", documentId);
  if (error) throw error;
  return "done";
}

/**
 * Removes the finished purge job's own row. It names the deleted document or account, and nothing
 * else would ever remove it (jobs.owner_id has no foreign key). Only the holder of the lease may
 * remove it; the runner then finds no row to complete, which it treats as done for purge jobs.
 */
async function forgetOwnJob(job: JobRow, ownerId: string): Promise<void> {
  let query = adminClient().from("jobs").delete().eq("owner_id", ownerId).eq("id", job.id);
  if (job.lease_token) query = query.eq("lease_token", job.lease_token);
  const { error } = await query;
  if (error) throw error;
}

/**
 * DELETE /documents/:id, right after start_document_deletion committed: removes the document's
 * files at once, so a signed file link issued earlier stops working from the moment of the click
 * (IMPLEMENTATION.md 9.2), not when the purge job gets to it. The receipt counts are measured
 * first, exactly as the job would. The job still runs and verifies everything.
 */
export async function revokeDocumentFiles(
  ownerId: string,
  documentId: string,
  receiptId: string,
): Promise<void> {
  const receipt = await loadReceipt(ownerId, receiptId);
  if (!receipt || receipt.status === "complete") return;
  if (receipt.counts === null) {
    if (!(await ownsDocument(ownerId, documentId))) return;
    await recordCounts(ownerId, receipt.id, await countDocument(ownerId, documentId));
  }
  await removeFiles(ownerId, `${ownerId}/${documentId}`);
}

// ---------------------------------------------------------------------------
// purge_version: a replaced version (IMPLEMENTATION.md 9.1). The row stays as history.
// ---------------------------------------------------------------------------

export const purgeVersion: StepHandler = async (job, ctx) => {
  const ownerId = requireOwner(job);
  if (!job.version_id) throw new JobError("purge_without_version", true);
  const db = adminClient();
  const { data: version, error } = await db
    .from("document_versions")
    .select("id, document_id, status, object_path")
    .eq("owner_id", ownerId)
    .eq("id", job.version_id)
    .maybeSingle();
  if (error) throw error;
  if (!version || version.status === "purged") return "done";
  if (version.status !== "superseded") {
    // Never purge a version that may still answer: publish_version marks it superseded first.
    log.warn("purge_version_skipped", {
      jobId: job.id,
      versionId: version.id,
      status: version.status,
    });
    return "done";
  }

  for (const table of ["chunks", "pages", "document_briefs"] as const) {
    if (outOfTime(ctx)) return "yield";
    const { error: deleteError } = await db
      .from(table)
      .delete()
      .eq("owner_id", ownerId)
      .eq("version_id", version.id);
    if (deleteError) throw deleteError;
  }

  if (outOfTime(ctx)) return "yield";
  // Sample files live under samples/ and are shared: never removed (8.11).
  if (version.object_path.startsWith(`${ownerId}/`)) {
    const { error: removeError } = await db.storage.from(BUCKET).remove([version.object_path]);
    if (removeError) throw removeError;
    const slash = version.object_path.lastIndexOf("/");
    const left = await listFiles(version.object_path.slice(0, slash));
    if (left.includes(version.object_path)) throw new JobError("storage_not_empty", false);
  }

  const { error: markError } = await db
    .from("document_versions")
    .update({ status: "purged" })
    .eq("owner_id", ownerId)
    .eq("id", version.id)
    .eq("status", "superseded");
  if (markError) throw markError;
  log.info("version_purged", { jobId: job.id, versionId: version.id });
  return "done";
};

// ---------------------------------------------------------------------------
// purge_document (IMPLEMENTATION.md 9.2)
// ---------------------------------------------------------------------------

export const purgeDocument: StepHandler = async (job, ctx) => {
  const ownerId = requireOwner(job);
  const documentId = job.document_id;
  if (!documentId) throw new JobError("purge_without_document", true);
  const receiptId = cursorReceiptId(job);
  const receipt = receiptId ? await loadReceipt(ownerId, receiptId) : null;
  if (receipt?.status === "complete") {
    await forgetOwnJob(job, ownerId);
    return "done";
  }

  const { data: document, error } = await adminClient()
    .from("documents")
    .select("id, status")
    .eq("owner_id", ownerId)
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw error;
  // Access must already be revoked (start_document_deletion); never purge a live document.
  if (document && document.status !== "deleting") throw new JobError("document_not_deleting", true);

  // Counted only while the owner's row exists: recipients come from ownerless model_usage rows.
  if (document && receipt && receipt.counts === null) {
    await recordCounts(ownerId, receipt.id, await countDocument(ownerId, documentId));
  }

  const step = await purgeDocumentData(ownerId, documentId, job.id, ctx);
  if (step === "yield") return "yield";

  if (receipt) await completeReceipt(ownerId, receipt.id);
  await forgetOwnJob(job, ownerId);
  log.info("document_purged", { jobId: job.id, documentId, receiptId: receipt?.id ?? null });
  return "done";
};

// ---------------------------------------------------------------------------
// purge_account (IMPLEMENTATION.md 9.3): user-requested deletion and guest expiry
// ---------------------------------------------------------------------------

/**
 * The account receipt: from the job cursor (DELETE /account), else the pending one a previous
 * slice created, else a new one (guest expiry queues the job without a receipt).
 */
async function accountReceipt(job: JobRow, ownerId: string): Promise<ReceiptState | null> {
  const fromCursor = cursorReceiptId(job);
  if (fromCursor) return loadReceipt(ownerId, fromCursor);
  const { data, error } = await adminClient()
    .from("deletion_receipts")
    .select("id, status, counts")
    .eq("owner_id", ownerId)
    .eq("kind", "account")
    .eq("status", "pending")
    .order("requested_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data) return data;

  const { data: profile, error: profileError } = await adminClient()
    .from("profiles")
    .select("id")
    .eq("id", ownerId)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) return null; // the account is already gone; finish the remaining steps only
  const { data: created, error: insertError } = await adminClient()
    .from("deletion_receipts")
    .insert({ owner_id: ownerId, kind: "account" })
    .select("id, status, counts")
    .single();
  if (insertError) throw insertError;
  return created;
}

/** Guest workspaces are purged this long after last use (9.3; the cron uses the same interval). */
export const GUEST_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

async function hasPendingAccountReceipt(ownerId: string): Promise<boolean> {
  const { count, error } = await adminClient()
    .from("deletion_receipts")
    .select("*", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("kind", "account")
    .eq("status", "pending");
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** Hides every document and stops the owner's other jobs, as start_account_deletion does. */
async function revokeAccess(ownerId: string, currentJobId: string): Promise<void> {
  const db = adminClient();
  const { error } = await db
    .from("documents")
    .update({ status: "deleting", active_version_id: null, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("status", "active");
  if (error) throw error;
  const { error: jobsError } = await db
    .from("jobs")
    .update({
      state: "cancelled",
      updated_at: new Date().toISOString(),
      finished_at: new Date().toISOString(),
    })
    .eq("owner_id", ownerId)
    .neq("id", currentJobId)
    .in("state", ["queued", "running"]);
  if (jobsError) throw jobsError;
}

async function deleteOwnerRows(ownerId: string, receiptId: string | null, currentJobId: string) {
  const db = adminClient();
  // Messages and their sources go with their conversations (foreign key cascade).
  const steps = [
    db.from("conversations").delete().eq("owner_id", ownerId),
    db.from("usage_daily").delete().eq("owner_id", ownerId),
    db.from("rate_limits").delete().like("bucket", `%:${ownerId}`),
    db.from("jobs").delete().eq("owner_id", ownerId).neq("id", currentJobId),
  ];
  for (const query of steps) {
    const { error } = await query;
    if (error) throw error;
  }
  let receipts = db.from("deletion_receipts").delete().eq("owner_id", ownerId);
  if (receiptId) receipts = receipts.neq("id", receiptId);
  const { error } = await receipts;
  if (error) throw error;
}

export const purgeAccount: StepHandler = async (job, ctx) => {
  const ownerId = requireOwner(job);
  const db = adminClient();

  if (!cursorReceiptId(job)) {
    // Guest expiry path: never remove an account that is no longer a guest.
    const { data: profile, error } = await db
      .from("profiles")
      .select("is_guest, last_seen_at")
      .eq("id", ownerId)
      .maybeSingle();
    if (error) throw error;
    // A guest who came back after the cron queued this job is kept: workspaces are purged seven
    // days after last use (9.3), and the job may have waited. The check applies only before the
    // purge has started (no pending receipt); a started purge always finishes.
    const active =
      profile?.is_guest === true &&
      Date.now() - Date.parse(profile.last_seen_at) < GUEST_EXPIRY_MS &&
      !(await hasPendingAccountReceipt(ownerId));
    if ((profile && !profile.is_guest) || active) {
      log.warn("purge_account_skipped", {
        jobId: job.id,
        reason: active ? "guest_active" : "not_guest",
      });
      // The row goes, so that the nightly cron can queue this guest again when they are stale.
      await forgetOwnJob(job, ownerId);
      return "done";
    }
  }

  const receipt = await accountReceipt(job, ownerId);
  if (receipt) job.cursor = { ...job.cursor, receiptId: receipt.id };

  if (receipt?.status !== "complete") {
    await revokeAccess(ownerId, job.id);
    if (receipt && receipt.counts === null) {
      await recordCounts(ownerId, receipt.id, await countAccount(ownerId));
    }
    for (const documentId of await ownerDocumentIds(ownerId)) {
      if (outOfTime(ctx)) return "yield";
      if ((await purgeDocumentData(ownerId, documentId, job.id, ctx)) === "yield") return "yield";
    }
    if (outOfTime(ctx)) return "yield";
    for (const folder of await listFolders(ownerId)) await removeFiles(ownerId, folder);
    await removeFiles(ownerId, ownerId);
    if (outOfTime(ctx)) return "yield";
    await deleteOwnerRows(ownerId, receipt?.id ?? null, job.id);
    if (receipt) await completeReceipt(ownerId, receipt.id);
  }

  // The receipt, the profile and every remaining owner row go with the auth user (cascade).
  const { error: authError } = await db.auth.admin.deleteUser(ownerId);
  if (authError && authError.status !== 404) throw authError;
  // Last, so that a failure before this point is retried with the job still there.
  await forgetOwnJob(job, ownerId);
  log.info("account_purged", { jobId: job.id });
  return "done";
};

/** Handlers for B's registry (jobs/registry.ts), keyed by JobKind. */
export const purgeHandlers = {
  purge_version: purgeVersion,
  purge_document: purgeDocument,
  purge_account: purgeAccount,
} satisfies Partial<Record<JobKind, StepHandler>>;
