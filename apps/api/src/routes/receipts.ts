import { Receipt, ReceiptList } from "@sourcelens/shared";
import { Router } from "express";
import { auth } from "../http/auth.js";
import { uuidParam } from "../http/validate.js";
import { notFound } from "../lib/errors.js";
import { getReceipt, listReceipts } from "../repo/receipts.js";

// Deletion receipts. Mounted by app.ts; see packages/shared/src/routes.ts for the contract.
export const receiptsRouter: Router = Router();

receiptsRouter.get("/receipts", async (_req, res) => {
  const receipts = await listReceipts(auth(res).db);
  res.json(ReceiptList.parse({ receipts }));
});

receiptsRouter.get("/receipts/:id", async (req, res) => {
  const id = uuidParam(req.params.id);
  const receipt = await getReceipt(auth(res).db, id);
  if (!receipt) throw notFound();
  res.json(Receipt.parse(receipt));
});
