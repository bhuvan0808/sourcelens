import { DeleteAccountRequest, DeleteResponse } from "@sourcelens/shared";
import { Router } from "express";
import { auth } from "../http/auth.js";
import { parseWith } from "../http/validate.js";
import { kickRunner } from "../jobs/queue.js";
import { HttpError } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { checkSession, startAccountDeletion } from "../repo/profiles.js";

// DELETE /account. Mounted by app.ts; see packages/shared/src/routes.ts for the contract.
export const accountRouter: Router = Router();

/**
 * Starts deleting the caller's account (IMPLEMENTATION.md 9.3): a typed confirmation, a fresh
 * session check with the Auth server, then one transaction that hides every document, writes a
 * pending receipt and queues the purge. The purge job deletes the data and finally the auth user.
 */
accountRouter.delete("/account", async (req, res) => {
  const { userId, token } = auth(res);
  parseWith(DeleteAccountRequest, req.body);

  const session = await checkSession(token, userId);
  if (session === "unavailable") {
    throw new HttpError("internal", "Your session could not be confirmed. Try again in a moment.", {
      retryable: true,
    });
  }
  if (session === "ended") {
    throw new HttpError("unauthorized", "Your session has ended. Sign in again.");
  }

  const receiptId = await startAccountDeletion(userId);
  log.info("account_deletion_started", { receiptId });
  kickRunner();
  res.status(202).json(DeleteResponse.parse({ receiptId }));
});
