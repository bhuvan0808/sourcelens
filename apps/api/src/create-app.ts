import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { webOrigins } from "./config/env.js";
import { requireAuth } from "./http/auth.js";
import { touchLastSeen } from "./http/last-seen.js";
import { globalRateLimit } from "./http/rate-limit.js";
import { errorHandler, notFoundHandler } from "./lib/errors.js";
import { llmConfig } from "./llm/config.js";
import { buildSlots } from "./llm/models.js";
import { accountRouter } from "./routes/account.js";
import { askRouter } from "./routes/ask.js";
import { conversationsRouter } from "./routes/conversations.js";
import { documentsRouter } from "./routes/documents.js";
import { foldersRouter } from "./routes/folders.js";
import { healthRouter } from "./routes/health.js";
import { IMPORT_TEXT_PATH, importsRouter } from "./routes/imports.js";
import { importsRemoteRouter } from "./routes/imports-remote.js";
import { internalRouter } from "./routes/internal.js";
import { receiptsRouter } from "./routes/receipts.js";
import { samplesRouter } from "./routes/samples.js";
import { settingsRouter } from "./routes/settings.js";
import { toolsRouter } from "./routes/tools.js";
import { usageRouter } from "./routes/usage.js";

/**
 * Mounts middleware and routes on an Express app. Public routes come first; everything mounted after
 * requireAuth needs a verified Supabase access token, so a new route is private by default.
 */
export function mountApp(app: Express): void {
  // A configured model ID that matches no family fails startup, not the first question (DR 3.1).
  buildSlots(llmConfig());

  app.disable("x-powered-by");
  // Vercel is the one proxy in front of the function: trust exactly one hop of X-Forwarded-For.
  app.set("trust proxy", 1);

  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );

  const origins = new Set(webOrigins());
  app.use(
    cors({
      // Requests without an Origin header (server-to-server, cron) carry no browser credentials.
      origin: (origin, done) => done(null, !origin || origins.has(origin)),
      methods: ["GET", "POST", "PATCH", "DELETE"],
      allowedHeaders: ["Authorization", "Content-Type"],
      exposedHeaders: ["Retry-After"],
      maxAge: 7200,
    }),
  );

  // JSON bodies are small everywhere except POST /imports/text, which parses its own body (up to
  // 4.5 MB) after requireAuth, so only signed-in callers can send a large one.
  const smallJson = express.json({ limit: "64kb" });
  app.use((req, res, next) => (req.path === IMPORT_TEXT_PATH ? next() : smallJson(req, res, next)));

  // Public: /health and /ready, and /internal/* routes that check their own bearer secrets.
  app.use(healthRouter);
  app.use("/internal", internalRouter);

  // Private from here on.
  app.use(requireAuth);
  app.use(globalRateLimit);
  app.use(touchLastSeen);
  app.use(documentsRouter);
  app.use(importsRouter);
  app.use(samplesRouter);
  app.use(importsRemoteRouter);
  app.use(askRouter);
  app.use(toolsRouter);
  app.use(conversationsRouter);
  app.use(foldersRouter);
  app.use(receiptsRouter);
  app.use(usageRouter);
  app.use(settingsRouter);
  app.use(accountRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
}

/** A new, fully mounted app. Tests and dev.ts use this; the Vercel entry (index.ts) calls mountApp itself. */
export function createApp(): Express {
  const app = express();
  mountApp(app);
  return app;
}
