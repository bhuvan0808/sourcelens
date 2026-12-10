import { createApp } from "./create-app.js";
import { runSlice } from "./jobs/runner.js";
import { log } from "./lib/log.js";

// Local development server on :4000. In production Vercel serves index.ts.
const port = Number(process.env.PORT ?? 4000);
createApp().listen(port, () => {
  console.log(`SourceLens API listening on http://localhost:${port}`);
});

// Local job pump (DECISIONS 7.2, item 5): run a slice in-process every 30 s, never overlapping.
// No HTTP and no pg_net locally.
const SLICE_MS = 270_000;
let busy = false;
setInterval(() => {
  if (busy) return;
  busy = true;
  const controller = new AbortController();
  const started = Date.now();
  runSlice({ stopAt: started + SLICE_MS, signal: controller.signal })
    .catch((err: unknown) => {
      log.warn("dev_slice_failed", { errorName: err instanceof Error ? err.name : "unknown" });
    })
    .finally(() => {
      busy = false;
    });
}, 30_000).unref();
