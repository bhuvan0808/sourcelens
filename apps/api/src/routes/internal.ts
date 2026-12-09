import { Router } from "express";

// job runner and cron tick, protected by shared secrets, no user token. Mounted by app.ts; see packages/shared/src/routes.ts for the contract.
export const internalRouter: Router = Router();
