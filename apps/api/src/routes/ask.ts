import { Router } from "express";

// POST /ask (Server-Sent Events). Mounted by app.ts; see packages/shared/src/routes.ts for the contract.
export const askRouter: Router = Router();
