// POST /imports/url and POST /imports/youtube: documents made from a public web page, a public link
// to a PDF, or a public YouTube video (packages/shared/src/imports.ts). The API fetches or
// transcribes the source, lays it out as a PDF and creates the document like an upload
// (imports/create.ts), so the reader, citations, versions and deletion work the same way.
// Mounted by create-app.ts after requireAuth. Logs carry ids, counts, codes and timings only:
// never an address or any page or transcript text (invariant 15).
import { randomUUID } from "node:crypto";
import {
  ImportResponse,
  ImportUrlRequest,
  ImportYoutubeRequest,
  youtubeVideoId,
} from "@sourcelens/shared";
import { type RequestHandler, type Response, Router } from "express";
import { auth } from "../http/auth.js";
import { callerCountry } from "../http/country.js";
import { rateLimit } from "../http/rate-limit.js";
import { parseWith } from "../http/validate.js";
import { assertCanImport, createDocumentFromPdf } from "../imports/create.js";
import { checkFetchUrl, SafeFetchError } from "../imports/safe-fetch.js";
import { fetchErrorToHttp, importFromUrl } from "../imports/url.js";
import {
  assertYoutubeAllowed,
  type Fetcher,
  geminiTranscriber,
  mockTranscriber,
  prepareYoutubeVideo,
  type Transcriber,
  YOUTUBE_DEADLINE_MS,
} from "../imports/youtube.js";
import { HttpError } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { llmConfig } from "../llm/config.js";
import { killSwitches, runDeadline } from "../llm/index.js";
import { llmStore } from "../llm/store.js";
import { readConsent } from "../repo/ask.js";

export const importsRemoteRouter: Router = Router();

// ---------------------------------------------------------------------------------------------
// Test hooks.

let youtubeOverride: { transcriber?: Transcriber; fetcher?: Fetcher } | undefined;

/** Test hook: the transcriber and the oEmbed fetcher POST /imports/youtube uses. */
export function setYoutubeImportForTests(
  deps: { transcriber?: Transcriber; fetcher?: Fetcher } | undefined,
): void {
  if (process.env.NODE_ENV === "production") throw new Error("Not available in production.");
  youtubeOverride = deps;
}

// ---------------------------------------------------------------------------------------------
// Guards.

/** Per-user limits, counted before anything is fetched, so failed fetches cannot map a network. */
const fetchLimit = rateLimit({
  name: "import-fetch",
  limit: 20,
  windowSeconds: 3600,
  key: (_req, res) => `u:${auth(res).userId}`,
  failClosed: true,
});

/** Each video costs a request from Gemini's shared daily free allowance. */
const youtubeLimit = rateLimit({
  name: "import-youtube",
  limit: 10,
  windowSeconds: 3600,
  key: (_req, res) => `u:${auth(res).userId}`,
  failClosed: true,
});

function isYoutubeLink(raw: string): boolean {
  if (youtubeVideoId(raw)) return true;
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, "");
    return host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com";
  } catch {
    return false;
  }
}

/** Body checks that need no network, before the fetch limit counts the request. */
const checkUrlBody: RequestHandler = (req, _res, next) => {
  const { url } = parseWith(ImportUrlRequest, req.body);
  if (isYoutubeLink(url)) {
    throw new HttpError(
      "invalid_input",
      "This is a YouTube link. Add YouTube videos with the YouTube option.",
    );
  }
  try {
    checkFetchUrl(url);
  } catch (err) {
    if (err instanceof SafeFetchError) throw fetchErrorToHttp(err);
    throw err;
  }
  next();
};

const checkYoutubeBody: RequestHandler = (req, _res, next) => {
  const { url } = parseWith(ImportYoutubeRequest, req.body);
  if (!youtubeVideoId(url)) {
    throw new HttpError(
      "invalid_input",
      "This is not a link to a YouTube video. Paste the address of one video.",
    );
  }
  next();
};

/**
 * Uploads open and room for one more document, checked before any fetch or transcript is paid
 * for. The import itself (createDocumentFromPdf) checks every plan limit again with the real size.
 */
const checkRoom: RequestHandler = async (_req, res, next) => {
  const caller = auth(res);
  await assertCanImport({ ownerId: caller.userId, isGuest: caller.isGuest });
  next();
};

/** Gemini's free tier must be available here and consented to (DECISIONS.md 3.7). */
const checkYoutubeAllowed: RequestHandler = async (req, res, next) => {
  const caller = auth(res);
  const cfg = llmConfig();
  const [profile, switches] = await Promise.all([
    readConsent(caller.db, caller.userId),
    killSwitches(),
  ]);
  assertYoutubeAllowed({
    // AI_MOCK writes no real transcript, so it needs no key (like the mock chain).
    cfg: cfg.aiMock ? { ...cfg, geminiKey: cfg.geminiKey ?? "mock" } : cfg,
    country: callerCountry(req),
    profile,
    switches,
  });
  next();
};

/** Aborts when the client goes away before the answer is sent. */
function clientSignal(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}

importsRemoteRouter.use("/imports", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

// ---------------------------------------------------------------------------------------------
// Routes.

importsRemoteRouter.post("/imports/url", checkUrlBody, checkRoom, fetchLimit, async (req, res) => {
  const caller = auth(res);
  const { url } = parseWith(ImportUrlRequest, req.body);
  const startedAt = Date.now();
  const signal = clientSignal(res);
  let page: Awaited<ReturnType<typeof importFromUrl>>;
  try {
    page = await importFromUrl(url, { signal });
  } catch (err) {
    log.info("import_url_refused", {
      userId: caller.userId,
      code: err instanceof HttpError ? err.code : "error",
      aborted: signal.aborted,
      ms: Date.now() - startedAt,
    });
    throw err;
  }
  const created = await createDocumentFromPdf({
    ownerId: caller.userId,
    isGuest: caller.isGuest,
    title: page.title,
    sourceKind: page.sourceKind,
    sourceUrl: page.sourceUrl,
    bytes: page.bytes,
    pageCount: page.pageCount,
  });
  log.info("import_url_created", {
    documentId: created.documentId,
    versionId: created.versionId,
    sourceKind: page.sourceKind,
    status: page.stats.status,
    redirects: page.stats.redirects,
    fetchedBytes: page.stats.fetchedBytes,
    pdfBytes: page.bytes.byteLength,
    blocks: page.stats.blocks,
    chars: page.stats.chars,
    ms: Date.now() - startedAt,
  });
  res.status(201).json(ImportResponse.parse(created));
});

importsRemoteRouter.post(
  "/imports/youtube",
  checkYoutubeBody,
  checkYoutubeAllowed,
  checkRoom,
  youtubeLimit,
  async (req, res) => {
    const caller = auth(res);
    const { url } = parseWith(ImportYoutubeRequest, req.body);
    const cfg = llmConfig();
    const startedAt = Date.now();
    const runId = randomUUID();
    const signal = clientSignal(res);
    const transcriber =
      youtubeOverride?.transcriber ?? (cfg.aiMock ? mockTranscriber : geminiTranscriber(cfg));

    let prepared: Awaited<ReturnType<typeof prepareYoutubeVideo>>;
    try {
      prepared = await prepareYoutubeVideo(url, {
        runId,
        clientSignal: signal,
        deadlineAt: runDeadline(startedAt, YOUTUBE_DEADLINE_MS),
        deps: {
          cfg,
          store: llmStore(),
          transcriber,
          mock: cfg.aiMock,
          ...(youtubeOverride?.fetcher ? { fetcher: youtubeOverride.fetcher } : {}),
        },
      });
    } catch (err) {
      log.info("import_youtube_refused", {
        runId,
        userId: caller.userId,
        code: err instanceof HttpError ? err.code : "error",
        aborted: signal.aborted,
        ms: Date.now() - startedAt,
      });
      throw err;
    }

    let created: Awaited<ReturnType<typeof createDocumentFromPdf>>;
    try {
      created = await createDocumentFromPdf({
        ownerId: caller.userId,
        isGuest: caller.isGuest,
        title: prepared.title,
        sourceKind: "youtube",
        sourceUrl: prepared.sourceUrl,
        bytes: prepared.bytes,
        pageCount: prepared.pageCount,
      });
    } catch (err) {
      await prepared.recordUsage([]);
      throw err;
    }
    // Named with the document, so its deletion receipt lists Google Gemini as a recipient.
    await prepared.recordUsage([created.documentId]);
    log.info("import_youtube_created", {
      runId,
      documentId: created.documentId,
      versionId: created.versionId,
      segments: prepared.stats.segments,
      chars: prepared.stats.chars,
      pages: prepared.pageCount,
      pdfBytes: prepared.bytes.byteLength,
      transcribeMs: prepared.stats.transcribeMs,
      ms: Date.now() - startedAt,
    });
    res.status(201).json(ImportResponse.parse(created));
  },
);
