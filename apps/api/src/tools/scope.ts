// The scope of a tool run, resolved as the caller (RLS, invariants 2 and 4): their own active
// documents with a ready active version. An id the caller cannot see (not theirs, or being
// deleted) is not_found; their own document with no ready version yet is not_ready.
import type { ScopeDoc } from "../answer/types.js";
import { resolveScope } from "../answer/wiring.js";
import type { Db } from "../db/clients.js";

export type ToolScope =
  | { kind: "ok"; docs: ScopeDoc[] }
  /** No ids were given and the caller has no ready document. */
  | { kind: "empty" }
  | { kind: "not_found" }
  /** Every id is the caller's, but at least one has no ready version yet (still indexing). */
  | { kind: "not_ready" };

export async function resolveToolScope(
  db: Db,
  documentIds: readonly string[] | undefined,
): Promise<ToolScope> {
  const wanted = documentIds && documentIds.length > 0 ? [...new Set(documentIds)] : null;
  const scope = await resolveScope(db, wanted);
  if (scope.kind === "ok") return scope.docs.length > 0 ? scope : { kind: "empty" };
  if (!wanted) return { kind: "empty" };
  const { data, error } = await db.from("documents").select("id").in("id", wanted);
  if (error) throw error;
  return (data ?? []).length === wanted.length ? { kind: "not_ready" } : { kind: "not_found" };
}
