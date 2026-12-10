// Folders: a user's own way of grouping documents (packages/shared/src/folders.ts). A folder holds
// no text. Reads go through the caller's client, so row-level security shows only their own
// folders and documents; writes go through the secret key with an owner_id filter on every
// statement (CLAUDE.md invariants 2 and 3). A document can only be filed in a folder of its own
// owner: the composite foreign key documents (folder_id, owner_id) -> folders (id, owner_id)
// refuses anything else, and deleting a folder leaves its documents in place, unfiled.
import type { Folder } from "@sourcelens/shared";
import { adminClient, type Db } from "../db/clients.js";
import type { Tables } from "../db/types.js";
import { isoTimestamp } from "./document-dto.js";

const FOLDER_COLUMNS = "id, name, created_at" as const;

export type FolderRow = Pick<Tables<"folders">, "id" | "name" | "created_at">;

/** Postgres error codes turned into answers: unique_violation and foreign_key_violation. */
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

/** Rows per read when counting documents: PostgREST returns at most 1,000 (max_rows). */
const PAGE = 1000;

// ---------- Names and shapes (pure) ----------

/**
 * The name as stored and shown: control characters become spaces and lone surrogates U+FFFD
 * (Postgres refuses both in text), then Unicode NFC, so names that look the same are the same;
 * runs of white space become one space; trimmed. May be empty, or longer than the input when NFC
 * expands a character: the caller checks the length again.
 */
export function cleanFolderName(name: string): string {
  let out = "";
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) out += " ";
    else if (code >= 0xd800 && code <= 0xdfff) out += "�";
    else out += ch;
  }
  return out.normalize("NFC").replace(/\s+/g, " ").trim();
}

const byName = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Folders by name as people read them: case and accents ignored, numbers by value (2 before 10). */
export function sortFoldersByName(folders: readonly Folder[]): Folder[] {
  return [...folders].sort(
    (a, b) =>
      byName.compare(a.name, b.name) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

export function toFolder(row: FolderRow, documentCount: number): Folder {
  return {
    id: row.id,
    name: row.name,
    createdAt: isoTimestamp(row.created_at),
    documentCount,
  };
}

// ---------- Reads (request-scoped client) ----------

/** The caller's folders by name, each with its number of active documents. */
export async function listFolders(db: Db): Promise<Folder[]> {
  const [{ data, error }, counts] = await Promise.all([
    db
      .from("folders")
      .select(FOLDER_COLUMNS)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
    countDocumentsByFolder(db),
  ]);
  if (error) throw error;
  return sortFoldersByName((data ?? []).map((row) => toFolder(row, counts.get(row.id) ?? 0)));
}

/** How many folders the caller has. */
export async function countFolders(db: Db): Promise<number> {
  const { count, error } = await db.from("folders").select("id", { count: "exact", head: true });
  if (error) throw error;
  return count ?? 0;
}

/** The caller's active documents filed in one folder. */
export async function countFolderDocuments(db: Db, folderId: string): Promise<number> {
  const { count, error } = await db
    .from("documents")
    .select("id", { count: "exact", head: true })
    .eq("folder_id", folderId)
    .eq("status", "active");
  if (error) throw error;
  return count ?? 0;
}

/** The caller's active documents per folder. Documents being deleted do not count. */
async function countDocumentsByFolder(db: Db): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("documents")
      .select("id, folder_id")
      .eq("status", "active")
      .not("folder_id", "is", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    for (const row of rows) {
      if (row.folder_id) counts.set(row.folder_id, (counts.get(row.folder_id) ?? 0) + 1);
    }
    if (rows.length < PAGE) return counts;
  }
}

// ---------- Writes (secret key, always filtered by owner_id) ----------

/**
 * Creates a folder for the owner, with a name already cleaned by cleanFolderName. Null when the
 * owner already has a folder of that name, ignoring case (unique index folders_owner_name_key).
 */
export async function createFolder(ownerId: string, name: string): Promise<Folder | null> {
  const { data, error } = await adminClient()
    .from("folders")
    .insert({ owner_id: ownerId, name })
    .select(FOLDER_COLUMNS)
    .single();
  if (error) {
    if (error.code === UNIQUE_VIOLATION) return null;
    throw error;
  }
  return toFolder(data, 0);
}

export type RenameResult =
  | { status: "renamed"; row: FolderRow }
  | { status: "missing" }
  | { status: "taken" };

/**
 * Renames one of the owner's folders. "missing" when the owner has no such folder; "taken" when
 * another of their folders already has the name, ignoring case.
 */
export async function renameFolder(
  ownerId: string,
  folderId: string,
  name: string,
): Promise<RenameResult> {
  const { data, error } = await adminClient()
    .from("folders")
    .update({ name, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("id", folderId)
    .select(FOLDER_COLUMNS)
    .maybeSingle();
  if (error) {
    if (error.code === UNIQUE_VIOLATION) return { status: "taken" };
    throw error;
  }
  return data ? { status: "renamed", row: data } : { status: "missing" };
}

/**
 * Deletes one of the owner's folders. Its documents stay, unfiled: the foreign key clears their
 * folder_id. False when the owner has no such folder.
 */
export async function deleteFolder(ownerId: string, folderId: string): Promise<boolean> {
  const { data, error } = await adminClient()
    .from("folders")
    .delete()
    .eq("owner_id", ownerId)
    .eq("id", folderId)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * Files one of the owner's active documents in one of their folders, or takes it out of its
 * folder (null). False when the owner has no such active document, or no such folder: the
 * composite foreign key refuses another owner's folder, or one deleted meanwhile, in the same
 * statement, so there is no gap between a check and the write.
 */
export async function moveDocumentToFolder(
  ownerId: string,
  documentId: string,
  folderId: string | null,
): Promise<boolean> {
  const { data, error } = await adminClient()
    .from("documents")
    .update({ folder_id: folderId })
    .eq("owner_id", ownerId)
    .eq("id", documentId)
    .eq("status", "active")
    .select("id");
  if (error) {
    if (error.code === FOREIGN_KEY_VIOLATION) return false;
    throw error;
  }
  return (data ?? []).length > 0;
}
