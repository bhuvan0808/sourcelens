import { ConversationDetail, ConversationList } from "@sourcelens/shared";
import { Router } from "express";
import { auth } from "../http/auth.js";
import { uuidParam } from "../http/validate.js";
import { notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";
import {
  deleteConversation,
  getConversationDetail,
  listConversations,
} from "../repo/conversations.js";

// Saved conversations. Mounted by app.ts; see packages/shared/src/routes.ts for the contract.
export const conversationsRouter: Router = Router();

conversationsRouter.get("/conversations", async (_req, res) => {
  const conversations = await listConversations(auth(res).db);
  res.json(ConversationList.parse({ conversations }));
});

conversationsRouter.get("/conversations/:id", async (req, res) => {
  const id = uuidParam(req.params.id);
  const detail = await getConversationDetail(auth(res).db, id);
  if (!detail) throw notFound();
  res.json(ConversationDetail.parse(detail));
});

conversationsRouter.delete("/conversations/:id", async (req, res) => {
  const id = uuidParam(req.params.id);
  const deleted = await deleteConversation(auth(res).userId, id);
  if (!deleted) throw notFound();
  log.info("conversation_deleted", { conversationId: id });
  res.status(204).end();
});
