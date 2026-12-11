# SourceLens architecture

For reviewers. The README says what SourceLens does and why; this file says how each part works and where to read it. Every statement names its file. Where this file and the code differ, the code is right.

Measurements are dated where they appear; all are from 10 and 11 December 2026.

Sections: [1 Requests](#1-requests-identity-and-tenancy) · [2 Bot check](#2-the-bot-check-on-guest-sign-in) · [3 Answer graph](#3-the-answer-graph-langgraph) · [4 Models and budget](#4-models-fallbacks-and-the-budget) · [5 Indexing jobs](#5-indexing-jobs) · [6 Sources](#6-sources-other-than-pdf) · [7 Tools](#7-the-five-tools) · [8 Deletion](#8-deletion) · [9 Limits](#9-limits-and-switches) · [10 Headers and logs](#10-headers-and-logs) · [11 Deployment](#11-deployment) · [12 Known limits](#12-known-limits)

## 1. Requests, identity and tenancy

- **Who is calling.** The browser sends the Supabase access token as a bearer token. `requireAuth` (`apps/api/src/http/auth.ts`) verifies it with supabase-js `getClaims`: tokens signed with asymmetric keys are checked on the function against the project's cached signing keys (JWKS), others with the Auth server. The user ID and the guest flag come from the verified claims and from nowhere else; no route, function or SQL takes an owner ID from the client. A token outlives its account by up to an hour, so the middleware also reads the caller's own profile row and answers 401 when the account is gone.
- **Reads run as the user.** `userClient(token)` (`apps/api/src/db/clients.ts`) is created per request with the caller's token, so Postgres row-level security applies to every read even if application code has a bug. Each user table has one policy: select your own rows. There is no insert, update or delete policy, so a signed-in client can never write (`supabase/migrations/20261209000000_init.sql`). The documents policy also hides a document from the moment its deletion starts.
- **Writes use the secret key in one place.** `adminClient()` is used only by repository and job modules, and every statement filters by `owner_id`. SQL functions that run with definer rights cannot be executed by `anon` or `authenticated`; `match_passages` and `recheck_sources` run with the caller's rights.
- **404, never 403.** Anything the caller does not own, or that is being deleted, answers 404, so IDs cannot be probed (`apps/api/test/attack-tenancy.int.test.ts`).
- **Files.** The bucket is private and has no client policies. An upload goes from the browser straight to Storage through a signed upload URL for one exact path, valid for two hours; a read uses a signed URL that lasts 300 seconds (`FILE_URL_SECONDS` in `apps/api/src/routes/documents.ts`). An upload link cannot be revoked, so a trigger on `storage.objects` refuses any object whose path does not belong to an active document of that owner (`supabase/migrations/20261210020000_storage_upload_guard.sql`): a link issued before a deletion cannot store a file after it.
- **A new table ships with RLS and a two-account test** in the same commit (`apps/api/test/*.int.test.ts`).

## 2. The bot check on guest sign-in

- **Where it runs.** Only where a guest session starts: the "Try as guest" button on `/sign-in` (`apps/web/app/sign-in/sign-in-panel.tsx`) and, for a signed-out visitor, the first thing added from the home or the library (`apps/web/components/import/guest-captcha.tsx`). Google sign-in has no check. The widget is Cloudflare Turnstile through `@marsidev/react-turnstile`. On `/sign-in` it runs when the page loads and the button stays disabled until it returns a token. On the home it runs only when the visitor adds something, and stays invisible unless Cloudflare asks for interaction.
- **How the token is verified.** The browser passes the one-use token to `supabase.auth.signInAnonymously({ options: { captchaToken } })` (`apps/web/lib/auth/client.ts`). Supabase Auth, not our API, checks it with Cloudflare, using the Turnstile secret stored in Supabase's bot-protection setting (`scripts/configure-supabase.ts --captcha` sets it). The API never sees the token; it only receives the session Supabase issues.
- **Production and local.** Locally the web app uses Cloudflare's always-pass test site key and the local Supabase stack has CAPTCHA off (`supabase/config.toml`), so a guest session always starts. In production the real site key is set and the widget must pass before the button works. Enforcement on the Supabase side is a project setting: until it is on, a client that skips the widget and calls Supabase directly still gets a guest session. It was still off on 11 December 2026 (`docs/DECISIONS.md` 2.4), which is why the scripted production checks could start guest sessions without a token.
- **When it fails.** If the widget cannot load or run, the page says the security check could not run and points to Google sign-in. If it does not finish within 90 seconds on the home, the visitor is asked to try again. If Supabase rejects the token, the page says the check did not pass and asks for a fresh token, because a token works once. Too many guest sessions from one network: Supabase answers 429 and the page says to try again in an hour or continue with Google.
- **What else bounds a scripted guest.** Supabase's hourly limit on anonymous sign-ins per address, the guest plan (3 documents, 15 questions a day, 3 of them on paid models), the 25 paid questions a day shared by all guests, the daily cap, and expiry 7 days after the last visit.
- **Previews.** A Turnstile widget lists exact hostnames with no wildcards, so only the production domain passes; review happens on production.

## 3. The answer graph (LangGraph)

`apps/api/src/answer/graph.ts` builds one `StateGraph` with ten nodes and compiles it once per instance, without a checkpointer. LangGraph is the runtime and nothing more: each node is a plain function `(state, deps) => Partial<State>` in `apps/api/src/answer/nodes.ts`, with no framework import and its own unit tests. Per-request dependencies (the caller's database client, the provider chain, the embedder, the event emitter, the abort signal) arrive through `config.configurable.deps`. Every edge is a function of the state, written in code; no model output picks the next node.

```mermaid
flowchart TD
  start([question]) --> guard --> plan --> retrieve --> select --> write --> check --> judge --> decide
  decide -->|"something supported"| recheck
  recheck -->|"sources current"| reveal
  decide -.->|"nothing usable, round 1"| retrieve
  recheck -.->|"sources changed, round 1"| retrieve
  guard & plan & retrieve & select & write & check & judge & decide -.-> reveal
  reveal --> done([one terminal event])
```

Solid lines are the path of an answered question. The two dotted lines back to `retrieve` are the only loop, taken at most once. The unlabelled dotted lines to `reveal` are the early exits: a node that has settled on an abstention or an error goes straight there. In the code every edge after the first is conditional. The same shape is kept as a snapshot of `drawMermaid()` in `apps/api/src/answer/__snapshots__/policy.test.ts.snap`, so a change to the graph fails a test until the snapshot, and this diagram, are updated.

| Node | Run by | What it does |
|---|---|---|
| `guard` | code | Resolves the scope as the caller: their own documents, active, with a ready version. Nothing to search ends in the abstention `no_documents`. Rate limits, consent, the budget and the daily quotas are checked earlier, in `apps/api/src/answer/admission.ts`, before the stream opens, so a refused question uses up nothing. |
| `plan` | model (planner) | Rewrites a follow-up into a standalone question and proposes up to 3 search queries. Skipped for a first question of 200 characters or fewer: the question is the query. If the planner fails, the question is the query; no check is skipped. |
| `retrieve` | code | Embeds the queries, runs `match_passages` as the caller (vector and keyword search over active versions only, 12 passages per query) and merges the results. If embedding fails, keyword search runs alone and the answer says so. |
| `select` | code | Takes passages in rank order, none twice, up to 10 passages and 6,000 tokens. Nothing selected ends in an abstention. |
| `write` | model (writer) | Drafts sentences as schema-bound JSON, each with 1 to 3 unit IDs and a quote. The writer may say the evidence is insufficient and name what is missing. |
| `check` | code | Layer 1: format, citation IDs, the quote search, the number check (`apps/api/src/evidence/layer1.ts`). A free model's sentence needs a matched quote. |
| `judge` | model (judge) | Layer 2: a model of another family labels each kept sentence against its cited text only. A judge whose reported family matches the writer's is discarded. No judge available means `not_verified`, never a weaker check. |
| `decide` | code | Reveal (at most 10 sentences), one more retrieval round, or abstain (`apps/api/src/evidence/decide.ts`). |
| `recheck` | code | Layer 3: one query, as the caller, that every cited passage still belongs to the active version of a document that is not being deleted. |
| `reveal` | code | Rebuilds every citation (title, version, page, quote, rectangles) from fresh database rows, saves the turn and returns the one terminal payload: answer, abstention or error. A sentence left without a citation is not shown. |

**Bounds, all in code** (`apps/api/src/answer/bounds.ts`, `packages/shared/src/limits.ts`, `apps/api/src/llm/chain.ts`):

| Bound | Value |
|---|---|
| Retrieval rounds | 2. Round 2 needs a paid writer in round 1, at least 30 seconds left and at least 2 model calls left. Its queries are built by code from the writer's "missing" text; there is no second planner call. |
| Deadline | 45 seconds for the run, and never later than 30 seconds before the function's own limit (`runDeadline` in `apps/api/src/llm/index.ts`). |
| Model calls | 8 per question, retries and fallbacks included. |
| One attempt | Planner 8 s, writer 25 s, judge 20 s. A slot with under 5 s left is not tried. |
| Graph steps | LangGraph `recursionLimit` 25. |
| Abort | `res.on("close")` in `apps/api/src/http/sse.ts` aborts the run signal, which is passed to `graph.invoke` and to every model call. A client that left is sent nothing more; the usage row of the aborted call is still written. |

**Why no checkpointer.** A checkpointer copies the state, which holds retrieved passages and drafts, into its own tables at every step. That would be one more store for deletion to purge, and a run lasts seconds, so there is nothing to resume.

**What does not use the graph.** Indexing is a job pipeline (section 5). The five tools run the same checks as plain code in `apps/api/src/tools/run.ts` (section 7): one pass with no cycles needs no graph. The only LangGraph import in the repository is in `graph.ts`, and `apps/api/src/answer/policy.test.ts` fails if any other LangChain package is imported. No tracing service is configured (section 10).

## 4. Models, fallbacks and the budget

All model calls go through one provider chain (`apps/api/src/llm/chain.ts`). Code keeps an ordered list of slots per role and decides which runs next; a model never does. The IDs below are the defaults in `apps/api/src/llm/config.ts`. Each can be changed by an environment variable, and a configured ID that matches no model family stops the API at startup.

### 4.1 Slots (`apps/api/src/llm/models.ts`)

| Slot | Provider | Model | Roles | Output cap (tokens) | Tier | Privacy class |
|---|---|---|---|---|---|---|
| `or-planner` | OpenRouter, paid key | `openai/gpt-6-luna` | planner | 400 | paid | `safety_retention`, or `zdr` when Azure serves it |
| `or-writer` | OpenRouter | `openai/gpt-6-luna` | writer | 2,500 | paid | same |
| `or-writer-fb1` | OpenRouter | `anthropic/claude-haiku-5.5` | writer | 2,500 | paid | `zdr` |
| `or-judge` | OpenRouter | `google/gemini-4-hydrogen` | judge, brief judge | 3,000 / 2,000 | paid | `safety_retention` |
| `or-judge-fb1` | OpenRouter | `google/gemini-3.1-flash-lite` | judge, brief judge | 1,200 | paid | `safety_retention` |
| `or-judge-economy` | OpenRouter | `anthropic/claude-haiku-5.5` | judge, brief judge | 1,200 | paid | `zdr` |
| `or-brief` | OpenRouter | `openai/gpt-6-luna` | brief writer | 3,000 | paid | as `or-writer` |
| `gemini-a` | Google Gemini API, free tier | `gemini-3.5-flash-lite` | writer | 4,096 | free | `may_train` |
| `gemini-b` | Google Gemini API, free tier | `gemini-3.1-flash-lite` | writer, judge | 4,096 / 1,500 | free | `may_train` |
| `or-free` | OpenRouter, free key | `meta/muse-ember-1.1:free` | writer, judge | 4,000 / 1,500 | free | `safety_retention` |
| `groq-planner` | Groq, free tier | `openai/gpt-oss-20b` | planner | 600 | free | `retained`, or `zdr` when `GROQ_ZDR_CONFIRMED` is set |
| `groq-writer` | Groq | `openai/gpt-oss-120b` | writer | 2,000 | free | same |
| `groq-judge` | Groq | `qwen/qwen3.8-27b` | judge | 2,000 | free | same |
| `groq-judge-alt` | Groq | `openai/gpt-oss-120b` | judge | 2,000 | free | same |

Privacy classes, weakest first: `may_train` (the provider may use the text and reviewers may read it), `retained` (no training, kept up to 30 days), `safety_retention` (no training; the host may keep requests to detect abuse), `zdr` (nothing kept). Input caps: 12,000 tokens for paid and Gemini writers (6,000 of them evidence), 8,000 for paid judges, 5,000 for Groq's writer and judges, whose request, input plus output, stays under 7,500. Every call sets an output cap and `maxRetries: 0`, and none sends a temperature. Every OpenRouter call sends `zdr: true`, `data_collection: "deny"` and `require_parameters: true` (`apps/api/src/llm/call.ts`); in production the deny setting cannot be switched off.

### 4.2 Order per role (`orderFor` in `chain.ts`)

| Role | Order |
|---|---|
| Planner | `or-planner`, then `groq-planner` if free providers are allowed. If both fail, the question itself is the query. |
| Writer | `or-writer`, `or-writer-fb1`; then, if free providers are allowed: `gemini-a`, `gemini-b` (only with Gemini allowed), `or-free`, `groq-writer`. |
| Judge | Chosen after the writer returns, minus every slot of the writer's family (the slot's own, and the family of the model ID the provider reported). Paid, full mode: `or-judge`, `or-judge-fb1`, `or-judge-economy`. Economy mode: `or-judge-economy`, `or-judge-fb1`. Then, if free providers are allowed: `groq-judge`, `groq-judge-alt`, `or-free`, `gemini-b` (only with Gemini allowed). |
| Brief writer | `or-brief`, in full mode only. |
| Brief judge | The paid judge slots only, with the same family rule. |

A slot whose key is not set is left out. If no judge of another family is left, the run ends in the honest state `not_verified`. A run whose writer was a free model has one retrieval round, and each of its sentences needs a quote that is found in the source.

### 4.3 What moves the chain to the next slot (`apps/api/src/llm/classify.ts`)

The classifier reads status codes, structured error fields and headers, never message text, and turns every failure into one outcome.

| Outcome | Typical cause | What happens |
|---|---|---|
| `wait` | A per-minute limit, or OpenRouter's in-flight budget (402) | If the wait is 5 seconds or less and time allows: sleep and retry the same slot (once; twice for the in-flight budget). Otherwise the model's circuit opens for the stated wait and the next slot runs. |
| `too_large`, `truncated` | Groq 413; a reply cut off at the output cap | One retry on the same slot with 60% of the evidence, then the next slot. |
| `schema_rejected` | A 400 on the JSON schema | One retry one schema level down (ID enum, plain strings, JSON mode), then the next slot. |
| `invalid_output` | The reply does not parse, or fails our own schema check | Next slot. No circuit. |
| `unavailable` | 408, 5xx, a network error, or a timeout at the role's full cap | The model's circuit opens for 30, then 60, then 120 seconds on repeated failures. Next slot. |
| `config` | 404 or 503 "no endpoint", 401, other 4xx | The model's circuit (the key's, for a 401 from OpenRouter) opens for 10 minutes. Next slot. |
| `quota_exhausted` | A provider's daily limit, or our own daily counter | The slot is closed until the provider's reset: midnight Pacific for Gemini; the reset header, else 00:00 UTC, for Groq and OpenRouter free models. Next slot. |
| `budget_exhausted` | OpenRouter 402 or 403 on the key's credit limit; or our own price check before the call | From the provider: the paid key's circuit opens until 00:00 UTC and paid mode is off. From our own check: the slot is skipped for this run only. |
| `refused` | A moderation refusal | The chain stops. The reply is the abstention `refused`; no other provider is tried with the same text. |
| `deadline`, `aborted` | The run deadline cut the attempt short; the client left | The chain stops. No circuit, so one slow run cannot close a model for everyone. |

Circuits are rows in `provider_circuits`, shared by every instance and cached for 15 seconds (`apps/api/src/llm/store.ts`); a success closes the model's circuit. There are two scopes: the key (`key:openrouter`, `key:openrouter_free`) and the model (`model:{provider}:{model}`). Free slots also reserve from a daily counter before each call (`provider_quota`: 997 requests for OpenRouter free models, 950 requests and 190,000 tokens per Groq model, 480 requests per Gemini model). Every attempt that reached a provider writes one row to `model_usage` with the slot, the model that answered, tokens, cost, latency and outcome, and no content.

One consequence to know: a single 429 on an OpenRouter free model, even a momentary one from the upstream host, closes the free key until the reset time in the response, or until 00:00 UTC when there is none. Groq and Gemini then carry the free answers.

### 4.4 Who may use free providers (`apps/api/src/llm/eligibility.ts`, `apps/api/src/answer/policy.ts`)

- **Base consent** covers Groq and OpenRouter free models. It needs the switch, the "I am 18 or older" confirmation and the version of the text the person saw; when the text changes, everyone is asked again (`packages/shared/src/limits.ts`).
- **Gemini consent** is a second switch with Google's own warning. It counts only on top of current base consent, in a country on the allow-list (Google's available regions without the EEA, Switzerland and the UK; an unknown country is refused), and while `GEMINI_FREE_ENABLED` is on and a key is set. The country comes from Vercel's `x-vercel-ip-country` header.
- **The samples exception.** When every document in scope is a built-in sample, free slots may run without consent. They then receive the question as typed and no conversation history. Gemini still needs the 18 or older confirmation and an allowed country.
- **What the person sees.** With paid answering off, no consent and a free writer open, `/ask` answers 409 `fallback_consent_required` before any stream opens, and the app shows the consent dialog. With no free path at all it answers 503 `budget_reached` with the reason (`daily_cap`, `user_quota`, `floor` or `disabled`). A signed-in person gets 10 answers a day from free providers, a guest 5.

### 4.5 The budget guard (`apps/api/src/llm/budget.ts`, `apps/api/src/llm/budget-math.ts`)

- The app reads the paid key's limit and remaining credit from OpenRouter's `/api/v1/key` at most once a minute, and subtracts the cost of its own calls since that reading (with a 10-minute overlap, because OpenRouter's figure lags).
- **Paid mode** is `off` when the `paid_enabled` switch is off, when the key reports no credit limit (an uncapped key is never used), when less than 0.25 dollars remains (the floor), or when the day's spend has reached 1 dollar (the daily cap, until 00:00 UTC). It is `economy` when less than 1 dollar remains: the judge becomes `or-judge-economy` and no Document Brief is written. Otherwise it is `full`. The three amounts are `PAID_FLOOR_USD`, `DAILY_BUDGET_USD` and `ECONOMY_BELOW_USD`.
- **Before each paid call** the worst-case price (the input estimate plus the full output cap, at list price, plus 10%) must fit under both the daily cap and the floor, or the slot is skipped.
- **Per person.** 10 paid questions a day signed in, 3 as a guest, and 25 a day for all guests together (`apps/api/src/answer/admission.ts`). Past the allowance the run continues on free providers with consent, or is refused with the reason `user_quota`.
- **Kill switches.** Four rows in `app_config`, read through a 15-second cache: `asking_enabled`, `ingest_enabled`, `paid_enabled`, `free_enabled`. A missing row counts as off.
- **Operator view.** `GET /internal/usage` (bearer `CRON_SECRET`) returns today's spend by provider and slot, the key reading, open circuits and the job queue, with no content and no user IDs.
- **What a run costs** is in the README's "Running costs": a chat question 0.003 to 0.006 dollars, and about three quarters of that is the judge.

### 4.6 Provenance

Every answer and tool result carries `provenance`: the provider and model that wrote it, the provider and model that judged it, the tier (`primary` or `fallback`) and the weakest privacy class among the calls that saw text (`buildAnswer` in `apps/api/src/answer/nodes.ts`). The interface prints it under the answer as "Written by OpenRouter openai/gpt-6-luna · checked by OpenRouter google/gemini-4-hydrogen" (`apps/web/components/answer/copy.ts`), and an answer from a free provider adds a notice that names it. The model named is the one the provider reported, not the one requested. Each deletion receipt lists the providers, and for OpenRouter the upstream hosts, that received excerpts of that document, read from `model_usage`.

### 4.7 The free chain, as measured

Measured with the real providers on the night of 10 to 11 December 2026, first on a local stack and then on production. Each flow ran once or twice, so these are observations, not rates.

- **Every configured free model exists.** Each provider lists the model IDs in 4.1, and no call answered 404.
- **With both consents the free chain worked locally.** Chat questions and all five tools ran with Gemini's free tier writing (`gemini-a`, sometimes `gemini-b`) and Groq judging, and every citation checked quoted the stored text exactly.
- **Groq's default judge is the weak point.** On this project's key `groq-judge` (`qwen/qwen3.8-27b`) is limited to about 1,000 tokens a minute, and one judge call uses 470 to 1,670 output tokens. In the local runs it answered 429 in 8 of 18 attempts and returned text that was not JSON in 4 more (Groq's 400 `json_validate_failed`); `groq-judge-alt` answered 6 of 7. Since then a Groq 429 that names no waiting time (a request larger than the per-minute limit) closes that model for a minute, so the chain moves to the next slot instead of waiting 5 seconds and trying the same model again (`apps/api/src/llm/classify.ts`, row `groq_429_wait`).
- **Gemini's free tier answers 503 in bursts:** 3 of 14 writer attempts on `gemini-a`, and one attempt on `gemini-b` hung until the 25-second cap.
- **Two local tool runs failed, both with an honest state.** A Slides run ended `deadline_exceeded` after one Gemini slot answered 503 and the other hung, which left no time for a third writer. A Research run ended `not_verified` after both Groq judges returned invalid JSON and its 4 calls were used up.
- **Production has no OpenRouter free key.** `OPENROUTER_FREE_API_KEY` is not set there, so `or-free` is off. Without the Gemini consent the free tier is then Groq alone: `groq-writer` writes, and `groq-judge` is the only free judge of another family. That is about one free run a minute for all users together. On production, on a sample document under the samples exception, one free chat answer and one Summary succeeded; a second chat ended `not_verified` and a Flashcards run found no writer (`provider_unavailable`).
- **The free key's real allowance is smaller than the code assumes.** The OpenRouter free key used in the local tests reports 50 free-model requests a day; `quotaLimits` in `models.ts` assumes 1,000 and reserves up to 997. With such a key the provider's own 429 arrives first and closes the key until its reset (4.3).

## 5. Indexing jobs

Indexing is a Postgres job table with leases, run by short function invocations; there is no always-on worker (`apps/api/src/jobs/`; SQL functions in `supabase/migrations/20261210000000_v31_deltas.sql`).

- **Steps** (`apps/api/src/jobs/ingest.ts`, pure functions in `apps/api/src/ingest/`): validate (encryption, page count, the daily page quotas), extract text with pdf.js with a checkpoint every 25 pages, rebuild layout and tables and chunk (prose aims at 320 tokens; a table row is one unit), write the coverage report and the instruction flags, embed in batches of 100, publish in one transaction (`publish_version`).
- **Slices.** One invocation of `POST /internal/jobs/run` works until 30 seconds before the 300-second function limit, starts no new block with under 20 seconds left, saves its cursor and chains the next invocation. A job that needs more than 40 slices fails.
- **Leases.** `claim_job` hands out a job under a 330-second lease, longer than the function can live, so the job of a killed slice is reclaimed. Every checkpoint extends the lease, and every write is guarded by the lease token, so a cancelled or reclaimed job is never overwritten.
- **Two lanes.** Purges run first, on a light lane, until none is left. Then one heavy job (ingest or brief); only one heavy job holds a live lease at a time.
- **Failures.** An error retries with backoff (30 seconds doubling to 10 minutes, 5 attempts). A permanent error such as an encrypted PDF fails at once. A wait for a daily quota parks the job without using an attempt.
- **Triggers.** Confirming an upload kicks the runner. Slices chain themselves. pg_cron runs `kick_job_runner()` every 30 seconds, which posts to the runner through pg_net only when claimable work exists (the URL and secret are in Supabase Vault). A daily Vercel cron (03:17 UTC) and a GitHub Actions run every 6 hours call `GET /internal/cron/tick`, which also writes the heartbeat that keeps the free database from pausing, refreshes the budget reading and prunes old counters.
- **Locally** `npm run dev` runs the same slice function in process every 30 seconds (`apps/api/src/dev.ts`).
- **Internal routes** take no user token: each checks its own shared secret in constant time (`apps/api/src/routes/internal.ts`).

## 6. Sources other than PDF

Every source becomes a PDF, so one extractor, one citation format, one highlight and one purge serve them all (`packages/shared/src/imports.ts`).

- **Files converted in the browser.** Word, PowerPoint, text, Markdown, CSV and HTML files are read on the person's device into blocks (headings, paragraphs, lists, tables, quotes, code, page breaks): `apps/web/lib/import/`. Word and PowerPoint files are unzipped with `jszip` and read with a small XML reader of our own. Only the blocks are sent, to `POST /imports/text`; the original file never leaves the device. Limits: 20,000 blocks and 1,500,000 characters per import, in a request of at most 4.5 MB.
- **Web pages.** `POST /imports/url` fetches the page from our server, never from a model (`apps/api/src/imports/safe-fetch.ts`): http and https on ports 80 and 443 only, no credentials in the address, the host resolved once and the connection pinned to the addresses that were checked, private, loopback, link-local and metadata addresses refused before connecting and again after each of at most 3 redirects, 10 seconds to connect, 20 seconds in all, 10 MB at most. The page is reduced to its article with Mozilla's Readability over linkedom (`apps/api/src/imports/url.ts`); a link to a PDF is kept as that PDF. The site sees one request from "SourceLensBot/1.0", with no cookies and no user identifiers.
- **YouTube videos.** `POST /imports/youtube` runs only with Gemini consent, in a country where Gemini's free tier may be used. The API reads the title from YouTube's oEmbed endpoint and passes the video's public link to Gemini, which returns a transcript with timestamps; our server never downloads the video (`apps/api/src/imports/youtube.ts`). Gemini's free tier is often overloaded, so the transcription is tried up to 4 times, with pauses of 3, 8 and 15 seconds, only when the failure was "unavailable" and at least 45 seconds of the 240-second limit remain. The call is recorded like any other model call, so the document's deletion receipt lists Google. Measured once on a local stack, late on 10 December 2026: a 3-minute public talk was transcribed on the first attempt in 11 seconds and indexed in 4, and a question about it was answered with two exact citations.
- **The PDF builder** (`apps/api/src/imports/pdf-builder.ts`) lays blocks out with pdf-lib and the PDF standard fonts; tables are drawn as ruled grids that the same table extractor reads back. Those fonts draw the Windows-1252 (WinAnsi) character set only: common typography is mapped to its nearest form (`apps/api/src/imports/winansi.ts`), and an import where more than 20% of the characters cannot be drawn is refused instead of being stored as question marks. That is why non-Latin scripts are not supported yet.
- **Limits.** 20 web imports and 10 YouTube imports an hour per person, counted before anything is fetched (`apps/api/src/routes/imports-remote.ts`). An import also passes the same plan checks as an upload (documents, storage, pages).
- **Document text is data.** Block text, page text and transcripts are never placed in instructions; the transcription instruction is fixed text.

## 7. The five tools

`POST /tools/:kind` runs Summary, Flashcards, Slides, AI Writer and Research (`apps/api/src/routes/tools.ts`, `apps/api/src/tools/run.ts`). A run passes the same guard as a question (rate limits, consent, budget, quotas) and counts as one question.

| Tool | Reads | Options |
|---|---|---|
| Summary | One whole document: up to 40 passages spread evenly from start to end, as many as the model's evidence budget holds (`apps/api/src/tools/passages.ts`) | none |
| Flashcards | The same | 3 to 15 cards, 8 by default |
| Slides | The same | 3 to 10 slides, 6 by default |
| AI Writer | A search of the documents in scope, with the instruction as the query, in one round | an instruction of up to 1,000 characters |
| Research | The same | the same |

- **The same checks, as plain code.** One writer call, the code checks, one judge call (two only when the judge's input limit requires splitting the sentences), the lifecycle recheck, then citations rebuilt from the database. A sentence that fails is dropped, never rewritten; an item left with no sentence is dropped.
- **Labels are checked too.** Headings, slide titles and card fronts must be short plain text (160 characters at most), and any number in a label must appear in the text its item cites (`apps/api/src/tools/check.ts`).
- **Bounds.** One retrieval round; at most 4 model calls, 3 of them for the writer so the judge always has one; the same 45-second deadline and abort on disconnect. With no independent judge the result is the abstention `not_verified`. If the document changed while the tool ran, the result is an error that says so, not a stale result.
- **Nothing is saved.** A result lives in the browser until the person leaves or regenerates. Exports (.csv, .pptx, .md) are made in the browser (`apps/web/components/tools/export.ts`).
- **Not a graph.** The run is one pass with no cycles, so it is ordinary code that reuses the answer path's check, judge and citation functions.

## 8. Deletion

- **Access ends first, in one transaction.** `start_document_deletion` (init migration) hides the document, clears its active-version pointer, cancels its jobs, writes a pending receipt and queues the purge. From that commit the document is gone from search, lists and file links, because row-level security hides a document that is not active; the route also revokes the stored files at once (`DELETE /documents/:id` in `apps/api/src/routes/documents.ts` calls `revokeDocumentFiles`).
- **Then the purge** (`apps/api/src/lifecycle/purge.ts`), on the jobs' light lane. It counts first, then deletes saved answers that cited the document, passages and embeddings, pages, the brief and the files, checks that the folder in storage is empty, deletes the version records and the document, and completes the receipt. Every step is idempotent, so a retry carries on.
- **The receipt** holds counts and times, never a title or text. It names the companies that received excerpts: each model provider, and for OpenRouter the upstream host, read from `model_usage`, and always Cloudflare Workers AI (`apps/web/components/receipts/receipt-copy.ts`).
- **Late uploads.** A signed upload URL cannot be revoked, so the storage trigger refuses objects for a document that is no longer active (section 1).
- **Replacing a version** uses the same purge for the old version's file, pages and passages; `publish_version` swaps the pointer and queues it in one transaction. Saved answers that cited the old version keep their quotes and are labelled.
- **Account deletion** (`DELETE /account`, `apps/api/src/routes/account.ts`) needs the typed phrase "delete my account" and a fresh check of the session with the Auth server. It then runs the purge for every document and removes conversations, usage records, receipts and finally the account.
- **Guest expiry.** A daily pg_cron job queues the same account purge for guest workspaces not visited for 7 days (`supabase/migrations/20261210010000_requeue_guest_expiry.sql`).

## 9. Limits and switches

| Limit | Value | Where |
|---|---|---|
| Any authenticated request | 300 a minute per person | `apps/api/src/http/rate-limit.ts` |
| Questions and tool runs | 6 a minute per person, 30 a minute for everyone; refused if the counter cannot be reached | same |
| Uploads started | 10 an hour per person | `apps/api/src/repo/documents.ts` |
| Web imports, YouTube imports | 20 and 10 an hour per person | `apps/api/src/routes/imports-remote.ts` |
| Questions a day | 30 signed in, 15 as a guest | `packages/shared/src/limits.ts` |
| Of which on paid models | 10 and 3, and 25 for all guests together | same; `apps/api/src/answer/admission.ts` |
| Answers from free providers a day | 10 and 5 | same |
| Document Briefs a day | 5 and 1 | same |
| Pages indexed a day | 1,000 and 300 | same |
| Documents, file size, pages, storage | 10 documents, 50,000,000 bytes, 500 pages and 150 MiB signed in; 3, 20,000,000, 150 and 40 MiB as a guest | same |
| A question | 2,000 characters; the last 6 turns as history | same; `apps/api/src/repo/ask.ts` |

Rate limits are fixed windows counted in Postgres (`consume_rate_limit`), because serverless instances share no memory. Daily counters reset at 00:00 UTC. Uploads pause for everyone when the project reaches 80% of the free plan's storage or database size (`apps/api/src/repo/quota.ts`). The four kill switches are in section 4.5.

## 10. Headers and logs

- **Web.** `apps/web/lib/security/csp.ts` builds one Content-Security-Policy from `default-src 'self'`, with a written reason beside every other source: Cloudflare Turnstile, the API, Supabase, and the YouTube player and thumbnails for YouTube documents. Pages rendered per request (`/`, `/sign-in` and the signed-in pages) carry a per-request nonce; the two static pages (`/how-it-works`, `/privacy`) allow inline scripts and show no document text. The policy is sent as `Content-Security-Policy-Report-Only` until the build variable `CSP_MODE` is `enforce`; today it reports and blocks nothing. `X-Frame-Options: DENY`, `nosniff`, a referrer policy and a permissions policy are always in force.
- **API.** `helmet` with `default-src 'none'`, CORS limited to the web origin, JSON bodies capped at 64 KB (4.5 MB for `POST /imports/text`, after sign-in), and bearer tokens instead of cookies, so cross-site request forgery does not apply (`apps/api/src/create-app.ts`).
- **Answers** render through an allow-listed Markdown component: no images, no links, no raw HTML (`apps/web/components/answer/safe-markdown.tsx`).
- **Logs** (`apps/api/src/lib/log.ts`) are JSON lines of IDs, counts, timings, codes and verdicts. Any string longer than 80 characters is replaced by `[redacted:<length>]`, so content cannot slip in by accident, and errors are logged by name or code, never by message. There is no analytics, error-tracking or tracing service. Tracing is off by configuration, not by a check: `@langchain/core` would read `LANGSMITH_TRACING` or `LANGCHAIN_TRACING_V2` from the environment, neither is named in `.env.example` or the code, and the boot check that was planned to refuse them (`docs/IMPLEMENTATION.md` 8.7) was not built.

## 11. Deployment

- Two Vercel projects from one repository, in a Pro trial team that ends on 24 December 2026: the web app (Root Directory `apps/web`) and the API (Root Directory `apps/api`), both on Node 24 in `hnd1` (Tokyo), beside the Supabase project in `ap-northeast-1`. Production is the `build` branch, which is a Vercel project setting and not in the repository; an `ignoreCommand` in each `vercel.json` skips a project whose files did not change.
- The API is one Express function built from compiled output: `npm run build:api` runs `tsc`, and `apps/api/vercel.json` sets `outputDirectory: "dist"`, a 300-second limit, cancellation support and Fluid compute.
- The browser calls the API domain directly, with CORS and a bearer token; there is no Next.js rewrite in between.
- Migrations are five files in `supabase/migrations`, pushed by hand with `npm run db:push`; all five are applied to the hosted project. Nothing migrates at runtime and an applied file is never edited.

## 12. Known limits

The README's "What is not done" and "Known weaknesses" are the list. Four belong to this file:

- **The bot check is not enforced on the Supabase side yet** (section 2). Until it is, the limits in section 9 and the budget guard are what bound a scripted guest.
- **The free chain is fragile** (sections 4.3 and 4.7). Groq's default judge is limited to about 1,000 tokens a minute, Gemini's free tier answers 503 in bursts, one 429 closes an OpenRouter free key until its reset, and production has no OpenRouter free key at all. When no free writer or no independent free judge is open, the reply is an honest "unavailable" or "could not be checked", never an unchecked answer.
- **The Content-Security-Policy only reports** (section 10).
- **Nothing refuses a tracing variable at startup** (section 10). No tracing is configured, but that rests on the environment, not on code.
