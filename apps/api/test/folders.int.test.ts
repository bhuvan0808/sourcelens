// Folders (routes/folders.ts; contract in packages/shared/src/folders.ts) with two accounts. The
// table ships with row-level security and this test (CLAUDE.md invariant 5). Every route answers
// 404 for a folder or document the caller does not own (invariant 4); the composite foreign key
// keeps a document's folder in the same account even for the secret key; deleting a folder leaves
// its documents unfiled; deleting the account removes its folders.
import { randomUUID } from "node:crypto";
import {
  DeleteResponse,
  DocumentList,
  ErrorBody,
  FOLDER_LIMITS,
  Folder,
  FolderList,
} from "@sourcelens/shared";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, userClient } from "../src/db/clients.js";
import type { JobRow } from "../src/jobs/types.js";
import { purgeAccount } from "../src/lifecycle/purge.js";
import {
  type ApiResponse,
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";
import { freshCtx } from "./lifecycle-fixtures.js";

type Call = ReturnType<typeof apiAs>;

/** An active document with a published version 1 (publishing a first version queues no job). */
async function seedDocument(ownerId: string, title: string): Promise<string> {
  const { data, error } = await adminClient()
    .from("documents")
    .insert({ owner_id: ownerId, title })
    .select("id")
    .single();
  if (error) throw error;
  const versionId = randomUUID();
  const { error: versionError } = await adminClient()
    .from("document_versions")
    .insert({
      id: versionId,
      document_id: data.id,
      owner_id: ownerId,
      version_no: 1,
      file_name: "v1.pdf",
      object_path: `${ownerId}/${data.id}/${versionId}.pdf`,
      byte_size: 1000,
      status: "processing",
    });
  if (versionError) throw versionError;
  const { data: outcome, error: publishError } = await adminClient().rpc("publish_version", {
    p_version_id: versionId,
  });
  if (publishError) throw publishError;
  expect(outcome).toBe("published");
  return data.id;
}

/** Folders written straight into the table, as the API writes them. */
async function seedFolders(ownerId: string, names: string[]): Promise<void> {
  const { error } = await adminClient()
    .from("folders")
    .insert(names.map((name) => ({ owner_id: ownerId, name })));
  if (error) throw error;
}

async function ownerRows(table: "folders" | "documents", ownerId: string): Promise<number> {
  const { count, error } = await adminClient()
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId);
  if (error) throw error;
  return count ?? 0;
}

/** The stored folder_id of a document; undefined when the row is gone. */
async function storedFolderOf(documentId: string): Promise<string | null | undefined> {
  const { data, error } = await adminClient()
    .from("documents")
    .select("folder_id")
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw error;
  return data ? data.folder_id : undefined;
}

async function create(call: Call, name: string): Promise<Folder> {
  const res = await call("POST", "/folders", { name });
  expect(res.status).toBe(201);
  return Folder.parse(res.body);
}

async function list(call: Call): Promise<Folder[]> {
  const res = await call("GET", "/folders");
  expect(res.status).toBe(200);
  return FolderList.parse(res.body).folders;
}

function countOf(folders: Folder[], id: string): number | undefined {
  return folders.find((f) => f.id === id)?.documentCount;
}

/** documentId -> folderId, from GET /documents. */
async function filedAs(call: Call): Promise<Map<string, string | null>> {
  const res = await call("GET", "/documents");
  expect(res.status).toBe(200);
  return new Map(DocumentList.parse(res.body).documents.map((d) => [d.id, d.folderId]));
}

function file(call: Call, documentId: string, folderId: string | null) {
  return call("PATCH", `/documents/${documentId}/folder`, { folderId });
}

function expectError(res: ApiResponse, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(ErrorBody.parse(res.body).error.code).toBe(code);
}

/**
 * Runs the account's purge_account job to the end, as the runner would. The local job queue is
 * shared with other runs, so the job is claimed with a lease first; if another runner already
 * took it, this waits for that runner to finish it.
 */
async function runAccountPurge(ownerId: string): Promise<void> {
  const key = `purge_account:${ownerId}`;
  const { data, error } = await adminClient()
    .from("jobs")
    .update({
      state: "running",
      lease_token: randomUUID(),
      lease_until: new Date(Date.now() + 300_000).toISOString(),
      attempts: 1,
    })
    .eq("owner_id", ownerId)
    .eq("idempotency_key", key)
    .eq("state", "queued")
    .select("*");
  if (error) throw error;
  const row = data?.[0];
  if (row) {
    const job = { ...row, cursor: row.cursor ?? {} } as unknown as JobRow;
    for (let slice = 0; slice < 10; slice++) {
      if ((await purgeAccount(job, freshCtx())) === "done") return;
    }
    throw new Error("purge_account did not finish in 10 slices");
  }
  for (let i = 0; i < 300; i++) {
    const { data: left, error: readError } = await adminClient()
      .from("jobs")
      .select("state")
      .eq("owner_id", ownerId)
      .eq("idempotency_key", key)
      .maybeSingle();
    if (readError) throw readError;
    if (!left || left.state === "done") return;
    if (left.state === "failed" || left.state === "cancelled") {
      throw new Error(`purge_account ended ${left.state}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("purge_account did not settle");
}

describe("folders", () => {
  let api: RunningApi;
  let a: TestUser;
  let b: TestUser;
  let callA: Call;
  let callB: Call;
  const users: TestUser[] = [];

  let aDoc1: string;
  let aDoc2: string;
  let aDoc3: string;
  let bDoc: string;
  let aContracts: Folder;
  let aTaxes: Folder;
  let bContracts: Folder;

  async function newUser(): Promise<TestUser> {
    const user = await createTestUser("user");
    users.push(user);
    return user;
  }

  beforeAll(async () => {
    api = await startApi();
    [a, b] = await Promise.all([newUser(), newUser()]);
    callA = apiAs(api, a.token);
    callB = apiAs(api, b.token);
    [aDoc1, aDoc2, aDoc3, bDoc] = await Promise.all([
      seedDocument(a.id, "Supplier agreement"),
      seedDocument(a.id, "Price list"),
      seedDocument(a.id, "Old draft"),
      seedDocument(b.id, "Handbook"),
    ]);
  });

  afterAll(async () => {
    for (const user of users) {
      // Jobs have no foreign key to the account; a finished purge_account leaves none.
      await adminClient().from("jobs").delete().eq("owner_id", user.id);
      await deleteTestUser(user);
    }
    await api?.close();
  });

  it("creates folders with cleaned names, per account, and refuses a name taken ignoring case", async () => {
    aContracts = await create(callA, "  Contracts  ");
    expect(aContracts).toMatchObject({ name: "Contracts", documentCount: 0 });
    expect(Number.isNaN(Date.parse(aContracts.createdAt))).toBe(false);

    aTaxes = await create(callA, "Tax\n\treturns");
    expect(aTaxes.name).toBe("Tax returns");

    for (const name of ["contracts", "CONTRACTS ", "\tContracts"]) {
      const res = await callA("POST", "/folders", { name });
      expectError(res, 409, "conflict");
      expect(ErrorBody.parse(res.body).error.message).toBe(
        "You already have a folder with that name.",
      );
    }

    // A name belongs to one account: B may use the same one.
    bContracts = await create(callB, "Contracts");
    expect(bContracts.id).not.toBe(aContracts.id);
    expect(await ownerRows("folders", a.id)).toBe(2);
    expect(await ownerRows("folders", b.id)).toBe(1);
  });

  it("lists only the caller's folders, by name, and never lets them be cached", async () => {
    const res = await callA("GET", "/folders");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(FolderList.parse(res.body).folders.map((f) => f.id)).toEqual([aContracts.id, aTaxes.id]);
    expect(await list(callB)).toEqual([bContracts]);

    // Signed out, every folder route is refused before it runs.
    const signedOut = apiAs(api);
    expectError(await signedOut("GET", "/folders"), 401, "unauthorized");
    expectError(await signedOut("POST", "/folders", { name: "Mine" }), 401, "unauthorized");
    expectError(await signedOut("DELETE", `/folders/${aContracts.id}`), 401, "unauthorized");
    expectError(
      await signedOut("PATCH", `/documents/${aDoc1}/folder`, { folderId: null }),
      401,
      "unauthorized",
    );
  });

  it("refuses a name that is missing, empty once cleaned, too long or not text", async () => {
    const bodies = [
      undefined,
      {},
      { name: "" },
      { name: "   " },
      { name: "\u0001\u0002\u007f" },
      { name: "x".repeat(FOLDER_LIMITS.maxNameLength + 1) },
      { name: 42 },
      { name: null },
    ];
    for (const body of bodies) {
      expectError(await callA("POST", "/folders", body), 400, "invalid_input");
      expectError(await callA("PATCH", `/folders/${aTaxes.id}`, body), 400, "invalid_input");
    }
    expect(await ownerRows("folders", a.id)).toBe(2);

    // The longest name allowed is fine.
    const longest = "y".repeat(FOLDER_LIMITS.maxNameLength);
    const res = await callA("PATCH", `/folders/${aTaxes.id}`, { name: longest });
    expect(res.status).toBe(200);
    expect(Folder.parse(res.body).name).toBe(longest);
  });

  it("renames a folder, and refuses a name another of the caller's folders has", async () => {
    const res = await callA("PATCH", `/folders/${aTaxes.id}`, { name: "  2026   taxes " });
    expect(res.status).toBe(200);
    expect(Folder.parse(res.body)).toEqual({ ...aTaxes, name: "2026 taxes" });

    // Another case of its own name is no clash.
    const recased = await callA("PATCH", `/folders/${aTaxes.id}`, { name: "2026 Taxes" });
    expect(recased.status).toBe(200);
    expect(Folder.parse(recased.body).name).toBe("2026 Taxes");

    expectError(
      await callA("PATCH", `/folders/${aTaxes.id}`, { name: "contracts" }),
      409,
      "conflict",
    );
    expect((await list(callA)).map((f) => f.name)).toEqual(["2026 Taxes", "Contracts"]);
    expect(await list(callB)).toEqual([bContracts]);
  });

  it("files the caller's documents, shows the folder in GET /documents and counts them", async () => {
    for (const doc of [aDoc1, aDoc2, aDoc3]) {
      const res = await file(callA, doc, aContracts.id);
      expect(res.status).toBe(204);
      expect(res.body).toBeUndefined();
    }
    let filed = await filedAs(callA);
    expect([filed.get(aDoc1), filed.get(aDoc2), filed.get(aDoc3)]).toEqual([
      aContracts.id,
      aContracts.id,
      aContracts.id,
    ]);
    expect(countOf(await list(callA), aContracts.id)).toBe(3);
    expect(countOf(await list(callA), aTaxes.id)).toBe(0);

    // From one folder to another, then out of every folder.
    expect((await file(callA, aDoc2, aTaxes.id)).status).toBe(204);
    let folders = await list(callA);
    expect([countOf(folders, aContracts.id), countOf(folders, aTaxes.id)]).toEqual([2, 1]);
    expect((await file(callA, aDoc2, null)).status).toBe(204);
    filed = await filedAs(callA);
    expect(filed.get(aDoc2)).toBeNull();
    folders = await list(callA);
    expect([countOf(folders, aContracts.id), countOf(folders, aTaxes.id)]).toEqual([2, 0]);

    // Filing again where it already is, or unfiling an unfiled document, changes nothing.
    expect((await file(callA, aDoc1, aContracts.id)).status).toBe(204);
    expect((await file(callA, aDoc2, null)).status).toBe(204);

    // The rename answer carries the count too. B's lists show none of this.
    const renamed = await callA("PATCH", `/folders/${aContracts.id}`, { name: "Contracts" });
    expect(Folder.parse(renamed.body).documentCount).toBe(2);
    expect((await filedAs(callB)).get(bDoc)).toBeNull();
    expect(countOf(await list(callB), bContracts.id)).toBe(0);
  });

  it("refuses a folder id that is not a UUID", async () => {
    for (const body of [undefined, {}, { folderId: "not-a-uuid" }, { folderId: 7 }]) {
      expectError(await callA("PATCH", `/documents/${aDoc2}/folder`, body), 400, "invalid_input");
    }
    expect(await storedFolderOf(aDoc2)).toBeNull();
  });

  it("neither counts nor files a document that is being deleted", async () => {
    // What start_document_deletion does to the row, without queueing a purge on the shared queue.
    const { error } = await adminClient()
      .from("documents")
      .update({ status: "deleting", active_version_id: null })
      .eq("owner_id", a.id)
      .eq("id", aDoc3);
    if (error) throw error;

    expect(countOf(await list(callA), aContracts.id)).toBe(1);
    expectError(await file(callA, aDoc3, aTaxes.id), 404, "not_found");
    expectError(await file(callA, aDoc3, null), 404, "not_found");
    expect(await storedFolderOf(aDoc3)).toBe(aContracts.id);
  });

  it("answers 404 to another account for every folder and document it does not own", async () => {
    const probes: [Call, "PATCH" | "DELETE", string, unknown][] = [
      [callB, "PATCH", `/folders/${aContracts.id}`, { name: "Mine now" }],
      [callB, "DELETE", `/folders/${aContracts.id}`, undefined],
      [callB, "PATCH", `/documents/${aDoc1}/folder`, { folderId: bContracts.id }],
      [callB, "PATCH", `/documents/${aDoc1}/folder`, { folderId: null }],
      [callB, "PATCH", `/documents/${bDoc}/folder`, { folderId: aContracts.id }],
      [callA, "PATCH", `/folders/${bContracts.id}`, { name: "Mine now" }],
      [callA, "DELETE", `/folders/${bContracts.id}`, undefined],
      [callA, "PATCH", `/documents/${bDoc}/folder`, { folderId: aContracts.id }],
      [callA, "PATCH", `/documents/${bDoc}/folder`, { folderId: null }],
      [callA, "PATCH", `/documents/${aDoc2}/folder`, { folderId: bContracts.id }],
      // Unknown and malformed ids look the same as another account's.
      [callA, "PATCH", `/folders/${randomUUID()}`, { name: "Ghost" }],
      [callA, "DELETE", `/folders/${randomUUID()}`, undefined],
      [callA, "PATCH", `/documents/${randomUUID()}/folder`, { folderId: null }],
      [callA, "PATCH", `/documents/${aDoc2}/folder`, { folderId: randomUUID() }],
      [callA, "PATCH", "/folders/not-a-uuid", { name: "Ghost" }],
      [callA, "DELETE", "/folders/not-a-uuid", undefined],
      [callA, "PATCH", "/documents/not-a-uuid/folder", { folderId: null }],
    ];
    for (const [call, method, path, body] of probes) {
      expectError(await call(method, path, body), 404, "not_found");
    }

    // Nothing was renamed, deleted or moved.
    expect(await list(callB)).toEqual([bContracts]);
    expect((await list(callA)).map((f) => f.name)).toEqual(["2026 Taxes", "Contracts"]);
    expect(await storedFolderOf(aDoc1)).toBe(aContracts.id);
    expect(await storedFolderOf(aDoc2)).toBeNull();
    expect(await storedFolderOf(bDoc)).toBeNull();
  });

  it("lets each account's own client read only its own folders and write none", async () => {
    const own: [TestUser, string[]][] = [
      [a, [aContracts.id, aTaxes.id]],
      [b, [bContracts.id]],
    ];
    for (const [user, ids] of own) {
      const { data, error } = await userClient(user.token).from("folders").select("id, owner_id");
      expect(error).toBeNull();
      expect((data ?? []).map((r) => r.id).sort()).toEqual([...ids].sort());
      expect(new Set((data ?? []).map((r) => r.owner_id))).toEqual(new Set([user.id]));
    }
    const foreign = await userClient(a.token).from("folders").select("id").eq("id", bContracts.id);
    expect(foreign.error).toBeNull();
    expect(foreign.data).toEqual([]);

    const dbA = userClient(a.token);
    const inserted = await dbA.from("folders").insert({ owner_id: a.id, name: "Direct" });
    expect(inserted.error?.code).toBe("42501");
    const updated = await dbA.from("folders").update({ name: "Direct" }).eq("id", aContracts.id);
    expect(updated.error?.code).toBe("42501");
    const deleted = await dbA.from("folders").delete().eq("id", aContracts.id);
    expect(deleted.error?.code).toBe("42501");
    // Nor can the client file a document itself.
    const filed = await dbA.from("documents").update({ folder_id: aTaxes.id }).eq("id", aDoc2);
    expect(filed.error?.code).toBe("42501");

    // Signed out (the publishable key alone): no access at all.
    const anon = createClient(
      process.env.SUPABASE_URL as string,
      process.env.SUPABASE_PUBLISHABLE_KEY as string,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
    );
    expect((await anon.from("folders").select("id")).error?.code).toBe("42501");

    expect((await list(callA)).map((f) => f.name)).toEqual(["2026 Taxes", "Contracts"]);
    expect(await storedFolderOf(aDoc2)).toBeNull();
  });

  it("refuses, in the database itself, a document in another account's folder", async () => {
    // Even the secret key, which bypasses row-level security, cannot cross accounts here.
    const moved = await adminClient()
      .from("documents")
      .update({ folder_id: bContracts.id })
      .eq("owner_id", a.id)
      .eq("id", aDoc2);
    expect(moved.error?.code).toBe("23503");
    const inserted = await adminClient()
      .from("documents")
      .insert({ owner_id: a.id, title: "Smuggled", folder_id: bContracts.id });
    expect(inserted.error?.code).toBe("23503");

    expect(await storedFolderOf(aDoc2)).toBeNull();
    const { count, error } = await adminClient()
      .from("documents")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", a.id)
      .eq("title", "Smuggled");
    expect(error).toBeNull();
    expect(count).toBe(0);
  });

  it("deletes a folder and leaves its documents in place, unfiled", async () => {
    expect((await file(callA, aDoc2, aContracts.id)).status).toBe(204);
    const res = await callA("DELETE", `/folders/${aContracts.id}`);
    expect(res.status).toBe(204);
    expect(res.body).toBeUndefined();

    expect((await list(callA)).map((f) => f.id)).toEqual([aTaxes.id]);
    const filed = await filedAs(callA);
    expect([filed.get(aDoc1), filed.get(aDoc2)]).toEqual([null, null]);
    // The document being deleted is unfiled too, and still there for its purge.
    expect(await storedFolderOf(aDoc3)).toBeNull();

    expectError(await callA("DELETE", `/folders/${aContracts.id}`), 404, "not_found");
    expectError(
      await callA("PATCH", `/folders/${aContracts.id}`, { name: "Back" }),
      404,
      "not_found",
    );
    expectError(await file(callA, aDoc1, aContracts.id), 404, "not_found");
    expect(await list(callB)).toEqual([bContracts]);

    // The name is free again.
    expect((await create(callA, "Contracts")).id).not.toBe(aContracts.id);
  });

  it(`caps an account at ${FOLDER_LIMITS.maxFolders} folders`, async () => {
    const c = await newUser();
    const callC = apiAs(api, c.token);
    const max = FOLDER_LIMITS.maxFolders;
    await seedFolders(
      c.id,
      Array.from({ length: max - 1 }, (_, i) => `Seeded ${i + 1}`),
    );

    const last = await create(callC, "Last one");
    const over = await callC("POST", "/folders", { name: "One too many" });
    expectError(over, 409, "conflict");
    expect(ErrorBody.parse(over.body).error.message).toContain(String(max));
    expect(await list(callC)).toHaveLength(max);

    // Renaming is not creating; deleting one makes room again.
    expect((await callC("PATCH", `/folders/${last.id}`, { name: "Renamed" })).status).toBe(200);
    expect((await callC("DELETE", `/folders/${last.id}`)).status).toBe(204);
    await create(callC, "One too many");
    expect(await ownerRows("folders", c.id)).toBe(max);
  });

  it("keeps the cap when several creates arrive at once", async () => {
    const d = await newUser();
    const callD = apiAs(api, d.token);
    const start = FOLDER_LIMITS.maxFolders - 3;
    await seedFolders(
      d.id,
      Array.from({ length: start }, (_, i) => `Seeded ${i + 1}`),
    );

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => callD("POST", "/folders", { name: `Burst ${i + 1}` })),
    );
    for (const res of results) expect([201, 409]).toContain(res.status);
    const created = results.filter((res) => res.status === 201).length;
    const total = await ownerRows("folders", d.id);
    expect(total).toBeLessThanOrEqual(FOLDER_LIMITS.maxFolders);
    expect(total).toBe(start + created);
    expect(await list(callD)).toHaveLength(total);
  });

  it("removes an account's folders when the account is deleted", async () => {
    const e = await newUser();
    const callE = apiAs(api, e.token);
    const doc = await seedDocument(e.id, "Lease");
    const home = await create(callE, "Home");
    await create(callE, "Work");
    expect((await file(callE, doc, home.id)).status).toBe(204);

    const res = await callE("DELETE", "/account", { confirm: "delete my account" });
    expect(res.status).toBe(202);
    DeleteResponse.parse(res.body);
    await runAccountPurge(e.id);

    expect(await ownerRows("folders", e.id)).toBe(0);
    expect(await ownerRows("documents", e.id)).toBe(0);
    const { data } = await adminClient().auth.admin.getUserById(e.id);
    expect(data.user).toBeNull();

    // The other accounts keep theirs.
    expect(await list(callB)).toEqual([bContracts]);
    expect((await list(callA)).map((f) => f.name)).toEqual(["2026 Taxes", "Contracts"]);
  }, 120_000);
});
