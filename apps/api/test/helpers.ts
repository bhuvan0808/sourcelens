// Shared helpers for integration tests (`*.int.test.ts`) against the local Supabase stack.
// Each test file starts the Express app on a random port and talks to it over HTTP, as the
// browser would, with real access tokens for two or more accounts.
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { createApp } from "../src/create-app.js";
import { adminClient } from "../src/db/clients.js";

export interface RunningApi {
  url: string;
  close: () => Promise<void>;
}

export async function startApi(): Promise<RunningApi> {
  const app = createApp();
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface TestUser {
  id: string;
  token: string;
  isGuest: boolean;
}

function publicClient() {
  return createClient(
    process.env.SUPABASE_URL as string,
    process.env.SUPABASE_PUBLISHABLE_KEY as string,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    },
  );
}

/**
 * A signed-in account: "user" is a confirmed email account created through the admin API (local
 * stack only); "guest" is an anonymous sign-in, like the Try as guest button.
 */
export async function createTestUser(kind: "user" | "guest" = "user"): Promise<TestUser> {
  const client = publicClient();
  if (kind === "guest") {
    const { data, error } = await client.auth.signInAnonymously();
    if (error || !data.session || !data.user) throw error ?? new Error("anonymous sign-in failed");
    return { id: data.user.id, token: data.session.access_token, isGuest: true };
  }
  const email = `test-${randomUUID()}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { error: createError } = await adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError) throw createError;
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session || !data.user) throw error ?? new Error("password sign-in failed");
  return { id: data.user.id, token: data.session.access_token, isGuest: false };
}

/** Removes the account and, through foreign keys, its rows. Storage objects are cleaned separately. */
export async function deleteTestUser(user: TestUser): Promise<void> {
  const { data } = await adminClient().storage.from("documents").list(user.id, { limit: 1000 });
  for (const folder of data ?? []) {
    const { data: files } = await adminClient()
      .storage.from("documents")
      .list(`${user.id}/${folder.name}`, { limit: 1000 });
    const paths = (files ?? []).map((f) => `${user.id}/${folder.name}/${f.name}`);
    if (paths.length) await adminClient().storage.from("documents").remove(paths);
  }
  await adminClient().auth.admin.deleteUser(user.id);
}

// Test bodies are asserted field by field, so they are loosely typed on purpose.
// biome-ignore lint/suspicious/noExplicitAny: test helper default
export interface ApiResponse<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

/** A tiny HTTP client bound to one caller. Pass no token to call as a signed-out visitor. */
export function apiAs(api: RunningApi, token?: string) {
  // biome-ignore lint/suspicious/noExplicitAny: test helper default
  return async function call<T = any>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(api.url + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      // not JSON (for example an event stream); keep the text
    }
    return { status: res.status, body: parsed as T, headers: res.headers };
  };
}

/** Uploads bytes to a signed upload URL returned by POST /documents or POST /documents/:id/versions. */
export async function putSignedUpload(
  upload: { bucket: string; path: string; token: string },
  bytes: Uint8Array,
): Promise<void> {
  const { error } = await publicClient()
    .storage.from(upload.bucket)
    .uploadToSignedUrl(upload.path, upload.token, new Blob([bytes], { type: "application/pdf" }), {
      contentType: "application/pdf",
    });
  if (error) throw error;
}

/**
 * A small, valid one-page PDF with the given lines of text (Helvetica, 12 pt). Good enough for
 * route tests; parser tests use the realistic fixtures in test/fixtures.
 */
export function minimalPdf(lines: string[] = ["SourceLens test document."]): Uint8Array {
  const escapePdf = (s: string) =>
    s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = [
    "BT",
    "/F1 12 Tf",
    "14 TL",
    "72 720 Td",
    ...lines.map((l) => `(${escapePdf(l)}) Tj T*`),
    "ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}
