import { Router } from "express";

// GET /health: liveness only, no dependencies, no authentication.
export const healthRouter: Router = Router();

healthRouter.get("/health", (_req, res) => {
  res.json({ ok: true });
});
