import cors from "cors";
import express from "express";
import helmet from "helmet";
import { webOrigins } from "./config/env.js";
import { requireAuth } from "./http/auth.js";
import { touchLastSeen } from "./http/last-seen.js";
import { globalRateLimit } from "./http/rate-limit.js";
import { errorHandler, notFoundHandler } from "./lib/errors.js";
import { accountRouter } from "./routes/account.js";
import { askRouter } from "./routes/ask.js";
import { conversationsRouter } from "./routes/conversations.js";
import { documentsRouter } from "./routes/documents.js";
import { healthRouter } from "./routes/health.js";
import { internalRouter } from "./routes/internal.js";
import { receiptsRouter } from "./routes/receipts.js";
import { samplesRouter } from "./routes/samples.js";
import { settingsRouter } from "./routes/settings.js";
import { usageRouter } from "./routes/usage.js";

/**
 * Builds the Express application. Public routes come first; everything mounted after
 * requireAuth needs a verified Supabase access token, so a new route is private by default.
 */
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // Vercel and the local proxy put the client address in X-Forwarded-For.
  app.set("trust proxy", true);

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

  app.use(express.json({ limit: "64kb" }));

  // Public: liveness, and internal routes that check their own shared secrets.
  app.use(healthRouter);
  app.use("/internal", internalRouter);

  // Private from here on.
  app.use(requireAuth);
  app.use(globalRateLimit);
  app.use(touchLastSeen);
  app.use(documentsRouter);
  app.use(samplesRouter);
  app.use(askRouter);
  app.use(conversationsRouter);
  app.use(receiptsRouter);
  app.use(usageRouter);
  app.use(settingsRouter);
  app.use(accountRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
