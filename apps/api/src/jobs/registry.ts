// One step handler per job kind (DECISIONS.md section 16): ingest is the jobs module's own, the
// brief belongs to the brief module and the purges to the lifecycle module.
import { briefHandler } from "../brief/job.js";
import { purgeHandlers } from "../lifecycle/purge.js";
import { ingestHandler } from "./ingest.js";
import type { JobKind, StepHandler } from "./types.js";

export const handlers: Record<JobKind, StepHandler> = {
  ingest: ingestHandler,
  brief: briefHandler,
  purge_version: purgeHandlers.purge_version,
  purge_document: purgeHandlers.purge_document,
  purge_account: purgeHandlers.purge_account,
};
