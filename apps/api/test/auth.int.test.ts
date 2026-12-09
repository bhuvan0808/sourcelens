import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

describe("authentication", () => {
  let api: RunningApi;
  let user: TestUser;
  let guest: TestUser;

  beforeAll(async () => {
    api = await startApi();
    user = await createTestUser("user");
    guest = await createTestUser("guest");
  });

  afterAll(async () => {
    await deleteTestUser(user);
    await deleteTestUser(guest);
    await api.close();
  });

  it("serves /health without a token", async () => {
    const res = await apiAs(api)("GET", "/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("rejects a missing token with 401 in the shared error shape", async () => {
    const res = await apiAs(api)("GET", "/documents");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("rejects a forged token", async () => {
    const [header, payload] = user.token.split(".");
    const forged = `${header}.${payload}.${"A".repeat(43)}`;
    const res = await apiAs(api, forged)("GET", "/documents");
    expect(res.status).toBe(401);
  });

  it("accepts real user and guest tokens", async () => {
    // An unknown route behind authentication: 404 proves the token was accepted.
    expect((await apiAs(api, user.token)("GET", "/no-such-route")).status).toBe(404);
    expect((await apiAs(api, guest.token)("GET", "/no-such-route")).status).toBe(404);
  });

  it("creates a guest profile marked as a guest", async () => {
    const { adminClient } = await import("../src/db/clients.js");
    const { data } = await adminClient()
      .from("profiles")
      .select("is_guest")
      .eq("id", guest.id)
      .single();
    expect(data?.is_guest).toBe(true);
  });
});
