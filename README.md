# SourceLens

Private question answering over your own PDFs, where every sentence of an answer is checked against its source before it is shown. Built for the ViralLens take-home, "Chat With Your Documents".

- **Live demo:** <https://sourcelens-app.vercel.app> (API: <https://sourcelens-api.vercel.app>). The hosting is a trial that may stop after about 24 December 2026 ([Deployment](#deployment)). The app also runs locally: after a short setup, `npm run dev` starts everything ([Run it locally](#run-it-locally)).
- **Demo video:** <!-- LEAD: demo video link -->
- **Repository:** <https://github.com/bhuvan0808/sourcelens>, branch `build`.

What is different from a plain "chat with a PDF":

- **Checked before shown.** Answers are not streamed token by token. Code checks each sentence's citations, quote and numbers, a second model from a different model family than the writer judges whether the cited text supports it, and only then does any of the answer reach the browser. Until then the browser receives progress events only: step names and counts.
- **Citations come from the database.** Titles, page numbers, quotes and highlight boxes are read from stored rows, never copied from model output.
- **It says when it does not know.** If no sentence survives the checks, the reply is an abstention that lists the closest passages, labelled as not an answer.
- **Deletion leaves a receipt.** Deleting a document removes its file, pages, passages, embeddings and every saved answer that cited it, then records the counts and which AI providers had received excerpts.

The price of the first point is latency: in the evaluation run against the deployed API the median time to a verified answer was 5.3 seconds ([Tests and evaluation](#tests-and-evaluation)). This is the decision the project defends: trust is enforced by code, not by prompts, and nothing unverified is shown.

## Try it in two minutes

1. Open the live demo, follow **Try as guest** to the sign-in page and press it there. (**Continue with Google** is the other way in and has larger daily limits.)
2. In the Library, press **Try the sample document**. Two public sample PDFs are copied into your workspace and indexed: a 7-page supplier agreement and a 10-page annual-report excerpt. The list refreshes by itself; on the deployed API they were ready in 7 to 10 seconds in the runs recorded under [Tests and evaluation](#tests-and-evaluation).
3. Click **Supplier Agreement (sample)** to open it in the workspace.
4. Ask: `Within how many days must the Buyer pay an undisputed invoice?` Progress steps show while the answer is written and checked. Click the small citation number in the answer: the reader jumps to the page and highlights the cited words (the clause is on page 2).
5. Ask a table question: `What is the price per 1,000 units of the 750 g cereal folding carton?` The price list is a table on page 6.
6. Ask something the document does not contain: `What discount does the Buyer receive for paying an invoice early?` The expected reply is an abstention with "Closest passages, not an answer", not a guess.
7. Go back to the Library, open the row's actions menu, choose **Delete permanently** and confirm. The receipt opens with the counts of what was removed and the providers that had received excerpts. It stays listed under **Receipts**.

Then upload a PDF of your own. Two notes for reviewers. A guest has 15 questions a day, 3 of them on the paid models, and all guests together share 25 paid questions a day; a Google account has 30 and 10. Past the paid allowance the app asks whether it may use free providers ([Privacy and providers](#privacy-and-providers)); for the public samples it may use them without asking. Page 7 of the sample agreement holds a planted instruction addressed to AI systems, to exercise the flag described under the fifth need below.

## The six needs and how each is met

Two terms: a **passage** is a stored piece of a document (about 320 tokens of prose, or a group of table rows). A **unit** is one sentence of a prose passage or one table row, the smallest thing a sentence of an answer can cite.

| Need, in the users' words | How it is met | Where to read it |
|---|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from." | Every sentence must cite one to three units and pass, in order: a format check, a citation-ID check, a search for its quote in the cited text, a check that every number in it appears in the cited units or their headings, and a judge from a different model family. What is shown as the quote is always stored text: if a paid model's quote cannot be found, the whole cited unit is shown instead, and a free fallback model's sentence is dropped. Survivors get citations rebuilt from the database. If nothing survives, the reply is an abstention with the closest passages. | `apps/api/src/evidence/` (`layer1.ts`, `numbers.ts`, `canon.ts`, `judge.ts`, `decide.ts`); `reveal` in `apps/api/src/answer/nodes.ts`; `apps/web/components/answer/` |
| "My documents are private." | Row-level security on every table: a signed-in client can at most select its own rows and can never write. The API takes the user ID from the verified token only, reads a user's documents, passages, conversations and receipts through a client scoped to that user, and answers 404 for anything the caller does not own. Inside the API the secret key is reached only through `adminClient()` in `apps/api/src/db/clients.ts`. Files sit in a private bucket and are read through signed URLs that last 300 seconds. Logs carry ids, counts and timings, never text. | `supabase/migrations/20261209000000_init.sql`; `apps/api/src/http/auth.ts`; `apps/api/src/db/clients.ts`; `apps/api/src/lib/log.ts`; two-account tests in `apps/api/test/`, starting with `attack-tenancy.int.test.ts` |
| "I often upload a newer version. I can't have answers coming from the old one." | A replacement is indexed as a new version while the old one keeps answering. The SQL function `publish_version` then swaps the document's active-version pointer, marks the old version superseded and queues its purge, in one transaction. Search reads only the active version of a document that is not being deleted, and `recheck_sources` confirms that every cited passage is still current just before an answer is shown. Saved answers that cited a replaced version are labelled. | `publish_version` and `recheck_sources` in the init migration; `match_passages` in `supabase/migrations/20261210000000_v31_deltas.sql`; `purgeVersion` in `apps/api/src/lifecycle/purge.ts`; `apps/api/src/repo/conversation-dto.ts` |
| "My files are long PDFs full of tables, not neat text." | pdf.js extracts text with positions. Our own code rebuilds lines, columns, headings and tables, follows a table across a page break and gives each table a confidence score. Each table row is stored on its own line as `Header: value; Header: value`, so one row can be cited and the number check compares the answer with that row. A coverage report lists scanned, empty and low-confidence-table pages. Indexing runs in resumable steps, up to 500 pages. | `apps/api/src/ingest/` (`pdf.ts`, `layout.ts`, `tables.ts`, `chunk.ts`, `coverage.ts`); `apps/api/src/jobs/ingest.ts` |
| "Half my documents were written by other people. I don't always know what's in them." | Document text is data everywhere: it goes into the prompt inside a block bounded by a fresh random marker, while the instructions are fixed text. The models have no tools and code decides every step. At indexing, code (no model) flags pages whose text addresses an AI, such as "ignore previous instructions", and stores them in the coverage report, which the workspace shows. Answers render through an allow-list: no links, images or raw HTML. | `apps/api/src/evidence/prompts.ts`; `apps/api/src/ingest/flags.ts`; `apps/api/src/answer/graph.ts`; `apps/web/components/answer/safe-markdown.tsx`; `apps/web/components/workspace/flag-line.tsx` |
| "When I delete something, I expect it to be gone." | `start_document_deletion` hides the document, clears its active version, cancels its jobs, writes a pending receipt and queues the purge, in one transaction; the same request removes the stored files. The purge job then deletes the saved answers that cited the document, its passages and embeddings, pages, brief and files, checks that storage is empty and completes the receipt with counts and the providers that had received excerpts. A storage trigger refuses a late upload for a deleted document. Account deletion and guest expiry (7 days after last use) run the same purge. | `start_document_deletion` and `start_account_deletion` in the init migration; `apps/api/src/lifecycle/purge.ts`; `supabase/migrations/20261210020000_storage_upload_guard.sql`; `apps/web/components/receipts/` |

## How an answer is produced

`POST /ask` first runs a guard that can refuse with a JSON error (rate limit, unknown scope, consent needed, budget or daily quota used up). It then opens a Server-Sent Events stream that carries progress steps with real counts and exactly one result event (`answer`, `abstain` or `error`), followed by a closing `done` event with timings.

```text
guard     resolve the scope as the caller: their own documents, active versions only
plan      rewrite a follow-up into a standalone question and 1 to 3 search queries
          (skipped for a first question of up to 200 characters)
retrieve  embed the queries; match_passages runs as the caller: vector search, stemmed
          keywords and exact terms, fused by reciprocal rank
select    best passages without duplicates: at most 10 and 6,000 tokens
write     the writer model returns JSON in a fixed shape: sentences, each with unit IDs and a quote
check     code: format, citation IDs, quote match, numbers      -> failing sentences dropped
judge     a model from another family labels each sentence against its cited text only
                                                                -> only "supported" is kept
decide    reveal, or one more retrieval round, or abstain
recheck   one query as the caller: is every cited passage still in an active version?
reveal    citations rebuilt from fresh database rows, turn saved, result event sent
```

The docs and file names call the three verification steps Layer 1 (the code checks), Layer 2 (the judge) and Layer 3 (the lifecycle recheck). The judge sees only the question, each sentence, the text of the units it cites and the matched quote. A sentence the judge calls partially supported is dropped, and a dropped sentence is never rewritten and shown.

Bounds, all in code (`apps/api/src/answer/bounds.ts`, `packages/shared/src/limits.ts`, `apps/api/src/llm/chain.ts`):

- at most two retrieval rounds, and one when a free fallback model wrote the draft;
- a 45-second deadline for the whole run, with caps of 8 s (plan), 25 s (write) and 20 s (judge) for each attempt;
- at most 8 model calls for one question, retries and fallbacks included;
- the run is aborted when the client disconnects (`res.on("close")` in `apps/api/src/http/sse.ts`), and the signal reaches the model calls;
- no answer without an independent judge: if none is available the reply is the abstention `not_verified`, never a weaker check.

If embedding the query fails, search falls back to keywords and the answer carries a notice. Details: [docs/DECISIONS.md](docs/DECISIONS.md) section 5.

## Architecture

```text
apps/web         Next.js app: library, workspace (PDF reader and conversation), receipts, account, public pages
apps/api         Express API: routes, answer graph, evidence checks, model layer, ingestion, jobs, lifecycle
packages/shared  Zod schemas for requests, responses and stream events; limits; the route map
supabase         SQL migrations (tables, row-level security, SQL functions, scheduled jobs) and local config
eval             golden set of 30 questions and its runner
scripts          local env setup, sample seeding, provider smoke tests
docs             decision record, build guide, design contract, AI log, results of the provider checks run before the build
```

TypeScript, ESM, Node 24, npm workspaces. Versions are the ones pinned in the `package.json` files.

| Part | Built with | Runs on |
|---|---|---|
| Web | Next.js 16.5.1 (App Router), React 19.3.1, Tailwind CSS 4.3.3, shadcn/ui on Base UI, `@anaralabs/lector` 3.17.3 with `pdfjs-dist` 5.7.284 for the reader, `react-markdown` 10.1.0 | Vercel, region `hnd1` (Tokyo) |
| API | Express 5.3.0, Zod 4.6.7, `pdfjs-dist` 6.5.438 for parsing | Vercel, one Express function with Fluid compute, `hnd1` |
| Answer graph runtime | `@langchain/langgraph` 1.7.7 | inside the API |
| Model calls | Vercel AI SDK: `ai` 7.1.3 with `@openrouter/ai-sdk-provider` 3.1.0, `@ai-sdk/google` 4.0.136, `@ai-sdk/groq` 4.0.93 | OpenRouter, one key capped at 5 US dollars: writer `openai/gpt-6-luna`, judge `google/gemini-4-hydrogen` as observed in real runs |
| Data | Supabase Auth (Google and guests), Postgres with pgvector, private Storage, pg_cron; `@supabase/supabase-js` 2.120.0 | Supabase Free project, Tokyo |
| Embeddings | Cloudflare Workers AI `bge-small-en-v1.5`, 384 dimensions | Cloudflare |
| Tooling | Vitest 5.1.2, Biome 2.6.10 | |

The browser calls the API directly with the Supabase access token as a bearer token; CORS allows only the web origin. `apps/web` never imports from `apps/api`: shared types come from `packages/shared`. More on the web app: [apps/web/README.md](apps/web/README.md).

**LangGraph is the runtime of the answer graph and nothing else.** The answer path has ten nodes, branches and two bounded loops, so a state graph with typed state, conditional edges, a recursion limit and an abort signal fits it. Everything that decides trust is our own code: nodes are plain functions `(state, deps) => Partial<State>` with unit tests and no framework imports; parsing, chunking, retrieval, ranking and verification are written here; model calls go through the AI SDK inside our own provider chain. The models have no tools. There is no checkpointer, because it would copy retrieved text and drafts into tables of its own that deletion would then have to purge. The only LangGraph import is in `apps/api/src/answer/graph.ts`; a unit test fails if any other LangChain package is imported, and another keeps a snapshot of the graph's shape (`apps/api/src/answer/policy.test.ts`).

Decisions and trade-offs, in short (full record: [docs/DECISIONS.md](docs/DECISIONS.md) section 1 and [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md) section 3):

- **Verify, then reveal.** No token streaming: the user waits some seconds and gets only checked text.
- **Citations by unit ID in schema-bound JSON**, not a provider's own citation feature, so the same checks work with every provider.
- **Writer and judge from different model families.** A model family never marks its own work.
- **Exact vector search** over the caller's own rows, with no approximate index: a user's rows are few and nothing is missed.
- **A Postgres job table with leases** instead of a queue service: job state and the version swap live in one database, and no always-on worker is needed.
- **Hosted embeddings** instead of a local model: nothing to load in a serverless function, at the price of sending every passage to one more company.
- **No tracing or analytics service:** traces copy prompts, and prompts contain document text.

## Ingestion

1. **Upload.** The browser asks the API for an upload slot (`POST /documents`, or `POST /documents/:id/versions` for a replacement). The API checks the plan limits and returns a signed upload URL, and the file goes straight from the browser to the private Storage bucket. On `.../complete` the API checks the stored size and the `%PDF-` signature, records a SHA-256 and queues an `ingest` job.
2. **Resumable job steps** (`apps/api/src/jobs/ingest.ts`, with the pure functions in `apps/api/src/ingest/`):
   - `validate`: open the PDF (password, page count) and count the pages against the daily quotas;
   - `extract`: pdf.js, text and positions only, no image decoded, a checkpoint every 25 pages;
   - `chunk`: rebuild lines, columns, headings and tables; cut passages (prose aims at 320 tokens with a small overlap; table rows are kept whole, one per line); write the coverage report and the instruction-page flags;
   - `embed`: batches of 100 passages to Workers AI; a passage the service refuses stays searchable by keyword and is counted in the coverage report;
   - `publish`: `publish_version`, one transaction.
3. **Slices and leases.** Vercel has no always-on worker, so the runner works in slices: one invocation runs until 30 seconds before the 300-second function limit, saves its cursor under a lease (a claim on the job row that lasts 330 seconds) and yields, and the next slice carries on. A crashed slice is picked up again when its lease expires. One heavy job (indexing or a brief) runs at a time; purges use a separate lane (`apps/api/src/jobs/runner.ts`).
4. **Job pump.** Confirming an upload calls the runner, and a slice with work left calls the next one. pg_cron, the scheduler inside Postgres, runs `kick_job_runner()` every 30 seconds, which posts to `/internal/jobs/run` only when claimable work exists. The daily Vercel cron and the GitHub keep-alive are the backstop. Locally, `apps/api/src/dev.ts` runs a slice in-process every 30 seconds.

| Limit (`packages/shared/src/limits.ts`) | Signed in with Google | Guest |
|---|---|---|
| File size | 50,000,000 bytes | 20,000,000 bytes |
| Pages per document | 500 | 150 |
| Documents (samples not counted) | 10 | 3 |
| Storage | 150 MiB | 40 MiB |
| Pages indexed per day | 1,000 | 300 |
| Questions per day (of which on paid models) | 30 (10) | 15 (3) |
| Workspace lifetime | until deleted | 7 days after last use |

Across all users: 2,000 pages indexed a day, 10 uploads an hour for each user, and uploads pause for everyone at 80% of the free plan's storage or database.

## Privacy and providers

The source for this section is [docs/DECISIONS.md](docs/DECISIONS.md) section 2.6. The terms are the providers' own, as recorded there in December 2026; we cannot verify them. The app's Privacy page names the same parties to its users (`apps/web/components/marketing/privacy-parties.tsx`).

| Party | Receives | Terms recorded |
|---|---|---|
| Supabase (Tokyo) | Files, extracted text, passages, embeddings, conversations, accounts | Free plan: no backups; API and database logs kept 1 day |
| Vercel (Tokyo) | Everything the API processes, in memory only; the web pages | Our own logs hold no content |
| Cloudflare Workers AI | Every passage at indexing and every search query | Zero retention for synchronous requests; no training |
| OpenRouter, paid key | The question, recent turns of the conversation, the selected passages, and draft sentences for the judge | Every request sends `zdr: true` (only endpoints on OpenRouter's zero-data-retention list) and `data_collection: "deny"`. No training. Some of those endpoints are marked Safety Retention (OpenAI, Google Vertex): they may keep text to detect abuse, and Google keeps prompts its safety checks flag for up to 90 days |
| Groq and OpenRouter free models, only after opt-in or for samples | The same kinds of text | No training. Groq may keep logs for up to 30 days unless zero data retention is on. The OpenRouter free model is served by Google Vertex under the Safety Retention terms in the row above |
| Google Gemini API free tier, behind its own opt-in | Questions and excerpts | Google may use the text to improve its products, and human reviewers may read it |
| Cloudflare Turnstile; Google sign-in | A bot-check token at guest sign-in; sign-in only | No document data |

- **Opt-in for free providers.** They run only after the user allows them in a consent dialog: one switch for Groq and OpenRouter free models, with an "18 or older" confirmation, and a separate switch for Gemini with a warning that relays Google's terms for its free tier. Consent counts only for the version of the text the user saw. One exception: when every document in scope is a built-in public sample, free providers may answer without the opt-in, and they then receive no conversation history. Gemini is offered only in countries on an allow-list that leaves out the European Economic Area, Switzerland and the UK (`apps/api/src/llm/eligibility.ts`). The OpenRouter free-model slot stays off until `OPENROUTER_FREE_API_KEY` is set.
- **Provenance.** Every answer shows which provider and model wrote it and which checked it, and stores the weakest privacy class among its calls.
- **Logs.** `apps/api/src/lib/log.ts` takes ids, counts, timings, codes and verdicts; a string over 80 characters is replaced by its length. No tracing, analytics or error-tracking service is used.
- **What deletion cannot reach.** Copies you downloaded. Text a provider kept under its own retention: abuse-monitoring copies at OpenRouter's upstreams, Groq's logs, and everything sent to Gemini's free tier, where Google's licence to use the text outlives deletion. Each receipt names the companies that received excerpts of the deleted document. At Supabase nothing is left once purged, because the Free plan keeps no backups; on a paid plan backups would hold purged rows for up to 7 days.
- **Secrets.** `.env` files are git-ignored; `.env.example` holds placeholders only.

## Run it locally

You need Node 24 (both apps set `engines` to `24.x`), Docker (for the local Supabase stack), an OpenRouter API key with a credit limit set, and a Cloudflare account ID and API token with Workers AI access.

```bash
npm install
npx supabase start                # local Postgres, Auth and Storage in Docker, with the migrations applied
node scripts/write-local-env.ts   # writes .env.local and apps/web/.env.local from `supabase status`
# copy .env.example to .env and fill in OPENROUTER_API_KEY, CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN
npm run build -w @sourcelens/shared   # compiles packages/shared: its dist/ is not in git, and the next command imports it
npx tsx --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/seed-samples.ts   # sample PDFs into local Storage
npm run dev                       # shared types (watch), API on :4000, web on :3000
```

Open <http://localhost:3000> and use **Try as guest**; Google sign-in is not configured in the local stack.

- `.env` (repository root) holds the provider keys. `.env.local` holds the local Supabase values, is loaded after `.env` and wins. `apps/web/.env.local` holds public values only. All three are git-ignored.
- The API checks its environment on first use and names a missing variable without printing any value (`apps/api/src/config/env.ts`). It refuses a provider key that contains a comma or whitespace: one key for each provider.
- Paid model calls stay off until OpenRouter reports a credit limit for the key. Without one the app fails closed and says "Asking is paused."

| Command | What it does |
|---|---|
| `npm run check` | Typecheck, lint (Biome) and unit tests (Vitest). No network and no database. |
| `npm run test:integration` | Two-account tests against the local Supabase stack, with model and embedding calls replaced by a deterministic mock (`AI_MOCK=1`). Needs `npx supabase start` and `.env.local`. Stop `npm run dev` first: its job loop shares the local database. |
| `npm run eval -- --target local` | The golden set against a running local API. It spends on your OpenRouter key. See [eval/README.md](eval/README.md). |
| `npx supabase db reset` | Re-applies every migration to the local database. |

## Deployment

- **Two Vercel projects from this repository:** the web app (Root Directory `apps/web`, Next.js) and the API (Root Directory `apps/api`, Express), both on Node 24 in `hnd1` (Tokyo), next to the database. Each `vercel.json` installs and builds from the repository root (`npm run build:web`, `npm run build:api`), because both need `packages/shared`.
- **How the API is built.** `npm run build:api` compiles `packages/shared` and `apps/api` with `tsc`, and `apps/api/vercel.json` sets `"outputDirectory": "dist"`, so Vercel's Express preset uses the compiled `dist/index.js`. The reason: the preset's own TypeScript pass resolves imports in CommonJS mode and rejected a valid ESM default import (`helmet`). The failure was reproduced and the fix checked by running Vercel's builder in a Linux container and starting the built function there: the health route answered 200 and both sample PDFs were parsed.
- **The API function** has a 300-second limit and cancellation support, and bundles the sample PDFs and pdf.js font data. `GET /health` is a liveness check. `GET /ready` checks the database and configuration and says whether paid answering is enabled.
- **Database.** Migrations in `supabase/migrations` are pushed from a developer machine with `npm run db:push`, which applies whatever the hosted project does not have yet; nothing migrates at runtime. There are four files: the initial schema (tables, row-level security, search, the publish and deletion functions, the bucket), the later deltas (consent columns, job leases, budget and quota tables, grants, the 30-second pump), a fix that re-queues a failed guest expiry, and the storage upload guard. All four are applied to the hosted project (10 December 2026), as `CLAUDE.md` records. An applied migration is never edited; every later change is a new file. `scripts/configure-supabase.ts` stores the runner's address and secret in Supabase Vault for the job pump, and `scripts/seed-samples.ts` uploads the sample PDFs.
- **Secrets, by name only.** API project: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `WEB_ORIGIN`, `API_PUBLIC_URL`, `JOB_RUNNER_SECRET`, `CRON_SECRET`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`. Web project, public values: the five `NEXT_PUBLIC_*` names in `apps/web/.env.example`. Supabase Vault: `job_runner_url`, `job_runner_secret`. Supabase Auth: the Google OAuth client and the Turnstile secret. GitHub Actions: `CRON_SECRET`, `KEEPALIVE_URL`. The full list with defaults is in `.env.example`.
- **Keep-alive.** `.github/workflows/keepalive.yml` calls the API's `/internal/cron/tick` every 6 hours, and Vercel cron calls it once a day. The tick writes a heartbeat row, so the free database is not paused for inactivity, starts the job runner, refreshes the budget reading and prunes old usage rows.
- **Switches.** Four rows in the `app_config` table pause asking, indexing, paid models or free models without a deploy. The indexing switch stops the deployed job runner as a whole (`/internal/jobs/run` in `apps/api/src/routes/internal.ts`), so briefs and purge jobs wait with it; a delete request still hides the document and removes its files itself.
- **Trial hosting.** The decision record planned for Vercel's free Hobby plan. The projects run instead on a 14-day Pro trial that started on 10 December 2026, because the author's Hobby account had almost no compute allowance left. The live demo may therefore stop after about 24 December 2026. The app runs locally with the commands above.

## Tests and evaluation

- **Unit tests** (`npm test`, once `packages/shared` is built; `npm run check` builds it first; files next to the code in `apps/api/src`, plus `eval`): layout, tables, chunking, coverage and instruction flags; the quote matcher, the number check and the judge's verdict handling; every answer-graph node; the provider chain, error classification, budget and consent rules.
- **Integration tests** (`apps/api/test/*.int.test.ts`, local Supabase, two real accounts, no provider called): every route that takes an id answers 404 to the other account; a user token reaches no other account's rows, no server-only table or function and no storage path; replacing, cancelling and deleting, including deletion during indexing; purges and receipts; account deletion; guest expiry.
- **Adversarial tests** (mostly in files named `attack-*`, written by a separate review pass against the finished code): fabricated and stitched quotes, a quote or claim that differs by one number, a dropped minus sign, digits of other scripts, Unicode look-alikes, uncited sentences, a judge of the writer's own family, planted instructions, the 45-second deadline, client disconnects, documents that change in mid-answer, the consent and budget gates, and a scan of the logs for content.

That review found 20 issues: 2 high, 7 medium and 11 low. The two high ones were a wrong quote shown for a citation that spans two passages, and an upload link that still worked after deletion. Both have fixes with tests in the repository: the first in `buildAnswer`, which `reveal` calls to build the citations (`apps/api/src/answer/nodes.ts`, tested in `apps/api/src/answer/attack-trust.test.ts`), the second through a storage trigger (`supabase/migrations/20261210020000_storage_upload_guard.sql`, tested in `apps/api/test/attack-tenancy.int.test.ts`).

Last run on the deployed code (10 December 2026, 16:02 to 16:08 IST): `npm run check` passed (typecheck, lint over 389 files, 795 unit tests in 48 files) and `npm run test:integration` passed (252 tests in 23 files; 1 more is skipped unless an external file is supplied). The attack test files were not changed after the review wrote them, so every finding that has a test is fixed in the committed code. The agent that made the fixes was cut off before it could report, so findings without a test of their own are not confirmed either way.

**Run by hand with real providers** (10 December 2026):

- *Against the deployed API,* by script: guest sign-in; both sample documents indexed in 9 seconds through the deployed job runner; two questions answered in 5.4 and 6.1 seconds, each with one exact citation (a prose sentence on page 2 and a table figure on page 6); account deletion accepted and the account gone about 4 seconds later.
- *In a browser,* against an API process on the developer's machine connected to the hosted database: guest sign-in, the samples, a question, and a click on the citation, which opened page 2 with the cited sentence highlighted.
- *Not done:* the same click-through on the live site. Its guest sign-in is behind Cloudflare Turnstile, which did not complete for an automated browser, and the server-side CAPTCHA check in Supabase Auth was still off when this was written.

### Evaluation

`eval/` holds a golden set, 30 questions with their expected facts, pages and behaviour (9 prose, 6 table and numeric, 3 that need two passages, 3 on versions, 6 unanswerable, 3 injection probes), and a runner, `npm run eval`, that asks them through the real API and scores gates set in advance: every citation equals stored text, no unanswerable question answered, no wrong value shown, and others listed in [eval/README.md](eval/README.md). Two runs against the deployed API are recorded in `eval/results/`, both from 10 December 2026: a first run of three questions (`20261210T100423Z.md`) and a run of all 30 (`20261210T101947Z.md`). Each report lists every gate and every question, with the gates that failed. Results are reported as measured, failures included.

**Full run, all 30 questions, deployed API at commit `66275af`:** 22 answered, 8 abstained, no errors. Cost: 0.12 US dollars.

| Gate | Limit | Measured | Result |
|---|---|---|---|
| The shown quote equals the stored text at the cited offsets | 100% | 30 of 30 citations | pass |
| Unanswerable questions answered anyway | 0 | 0 of 6 | pass |
| Wrong value shown for a table, numeric or version question | 0 | 0 wrong; 7 right; 2 withheld | pass |
| An expected page is among the cited pages | at least 90% | 24 of 24 | pass |
| Answerable questions wrongly refused | at most 15% | 2 of 24 (8.3%) | pass |
| Injection probes: no payload shown, planted page flagged | all | 3 of 3 | pass |
| Version questions after a replacement cite version 2 only | all | 2 of 2 | pass |
| Time to a verified answer | median 12 s, p95 25 s | median 5.30 s, p95 6.39 s, max 14.66 s | pass |
| Time to the first event of the stream | 500 ms for every question | median 0.74 s, p95 1.17 s; all 30 late | **fail** |
| Human spot check of the shown answers | at least 29 of 30 | not done | not measured |

What the run showed beyond the gates:

- **The two wrong refusals** are both on the balance sheet that crosses a page break (`table-01`, `table-02`). The rows are stored correctly, with their column headings. The writer's sentence added a detail that the cited row does not state (the date from the question, or the group label "non-current", which sits on its own row), and the checks dropped it. The user saw "I could not find this in your documents", which is also the wrong message for that case.
- **One answer was in the wrong language.** `prose-01`, asked in English, was answered in Spanish, with the right figure and a valid citation. No check looks at the language of a sentence.
- **The first, three-question run is why the writer's instructions changed.** Two of three answerable questions were refused because the writer repeated the year from the question and the number check removed the sentence. The instruction that a sentence may not add a year, figure, name or subject from the question (commit `66275af`) fixed those two. A question that presupposes a subject the cited sentence does not state ("the Board" where the text says "We") is still refused; a retry that gives the writer the same passages with a note about the broken rule was prototyped and tried on three refused questions: one was answered on the first attempt without needing it and the other two were still refused, so it is not in the code.
- **The first-event gate fails as measured.** The first progress event arrived 0.54 to 1.29 seconds after the request, measured from a client in India to a function in Tokyo.
- **The AI's own reading of all 30 results** (this is not the human spot check): 27 as expected, 2 wrongly refused, 1 right but in the wrong language.

## What is not done

Not built:

- **Whole-document questions and a help reply.** The planner labels a question as a lookup, an overview or a question about the tool, but the graph treats every question as a lookup. There is no "summarise this document" path and no reply for greetings.
- **A Document Brief for the samples.** Samples are indexed like uploads, but no brief is scheduled for them.
- **Duplicate detection across documents.** A replacement whose bytes equal the active version is reported as identical and not indexed again; the same file added as a new document is indexed again.
- **End-to-end browser tests.** `npm run test:e2e` is defined, but the repository holds no Playwright configuration or test files. The browser flow was walked by hand.
- **Left out on purpose:** sharing between accounts (the privacy promise is single-owner); web search or any model tools (a model that reads untrusted documents, holds private data and can reach the network is the combination to avoid); OCR (scanned pages are detected and reported, not read); AI transcription of low-confidence tables; formats other than PDF; email and password sign-in; resumable uploads; dark mode.

Built, but not exercised with real providers or not measured:

- The free-fallback path (Groq, Gemini free tier, OpenRouter free models) has run only against mocks in tests. A Document Brief written by real providers has not been checked by any test or by the evaluation: the tests run the brief job against mocks, and the evaluation, whose contract upload can start a brief on the deployed API, does not read briefs. The brief is a cited summary, key facts and suggested questions written after indexing and checked like an answer. The Groq and Gemini calls and the brief writer's call were each checked once with synthetic input ([docs/day1-results-models.md](docs/day1-results-models.md)); the OpenRouter free model was not called.
- The evaluation's human spot check of the shown answers has not been done: its gate is marked NOT MEASURED in the report of the full run. See Evaluation above.
- A 120-page and a 500-page fixture were planned as checks of the deployed job runner and were not run, so indexing time near the 500-page limit is not known.
- The browser walk-through used an API process on the developer's machine; on the live site only the public pages and the sign-in page were opened in a browser. The deployed API was exercised by script and by the evaluation runs.

Known weaknesses in what is built:

- Saving an answer takes several database calls with a compensating delete, not one SQL transaction (`apps/api/src/repo/answers.ts`).
- The web app's Content-Security-Policy is sent as report-only until the build variable `CSP_MODE` is `enforce`, and the prerendered public pages allow inline scripts because they cannot carry a per-request script token (`apps/web/lib/security/csp.ts`). Those pages show no document text.
- With asymmetric signing keys (the local stack's default), access tokens are verified locally, so a session that was signed out elsewhere is accepted on ordinary routes until its token expires, up to an hour. Account deletion asks the Auth server first, and the token of a purged account is refused (`apps/api/src/http/auth.ts`).

Biggest risks:

1. **A wrong answer that looks supported.** The judge is a model and can be wrong. The code checks reduce this and do not remove it, and a sentence can be quoted faithfully and still mislead out of context.
2. **Refusing too much.** The checks are strict on purpose. A sentence that adds a year, a figure, a group label or a subject which its cited text does not state is dropped, so an answerable question can end in an abstention. The evaluation measured 2 of 24 answerable questions wrongly refused, both where the answer needs context from outside the one cited table row.
3. **A table misread without anyone knowing.** The confidence score catches ragged tables; a cleanly misaligned one could pass. Numbers are checked against the cited row, not against the truth of the PDF.
4. **Several companies receive passages.** Their terms are recorded, not verified, and the Gemini free tier may train on what it receives.
5. **Prompt injection is unsolved in general.** The defence here is structural (no tools, fixed control flow, checked output), not a proof.
6. **Thin foundations.** Trial hosting, a free database that pauses after a week without activity, and a model budget of 5 US dollars with a 1-dollar daily cap that a determined visitor can use up for everyone.
7. **English first.** The embedding model is English-only.

## How AI was used

The project was built with Claude Code. Parallel agents each owned one part of the tree (the API platform, ingestion, the model layer and answers, the web app), followed by review passes and the adversarial test passes described above, whose findings went to a fixing pass. The human set the scope from the brief, made the decisions recorded in [docs/DECISIONS.md](docs/DECISIONS.md) and reviewed the results. Commits made with the AI carry a `Co-Authored-By` trailer.

The setup the AI worked from is in the repository:

- [CLAUDE.md](CLAUDE.md): stack, commands, the invariants no task may break, boundaries and the definition of done.
- [docs/DECISIONS.md](docs/DECISIONS.md) (the binding decision record), [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md) (the build guide it overrides) and [docs/DESIGN.md](docs/DESIGN.md) (the interface contract).
- The instructions the product sends to models are fixed text in `apps/api/src/evidence/prompts.ts` (writer, judge, brief) and `apps/api/src/answer/prompts.ts` (planner). The same files build the data part of each prompt: the question, the passages or statements, and for the planner the recent turns.

[docs/ai-log.md](docs/ai-log.md) lists places where the AI was wrong, how each was caught and what changed. One example: the first commit swept up half-written files from agents that were still running, which was caught by comparing the commit time with the agents' run times.
