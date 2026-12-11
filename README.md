<p align="center">
  <img src="docs/images/banner.png" width="800" alt="SourceLens. Every sentence checked against its source. Private chat with your documents, web pages and videos.">
</p>

<p align="center">
  Private chat with your documents, where every sentence of an answer is checked against its source before you see it.
</p>

<p align="center">
  <a href="https://sourcelens-app.vercel.app"><b>Live demo</b></a>
  &nbsp;&middot;&nbsp;
  <b>Demo video</b> <!-- LEAD: demo video link. Once the video is recorded, turn the bold "Demo video" on this line into a link to it, like the two around it. -->
  &nbsp;&middot;&nbsp;
  <a href="https://github.com/bhuvan0808/sourcelens"><b>Source</b></a>
</p>

<br>

## What it is

SourceLens is the ViralLens take-home, "Chat With Your Documents". You add a PDF, a Word or PowerPoint file, text, a web page or a YouTube video, then ask questions or turn it into a summary, flashcards, slides, a draft or a short research report. Every sentence that reaches the screen cites the lines it came from and has passed code checks and a second model's review first, so nothing is streamed while it is still unchecked. A citation opens the page with those lines highlighted. When nothing survives the checks, SourceLens says so and shows the closest passages instead of guessing. Deleting a document removes everything made from it and leaves a receipt.

<p align="center">
  <img src="docs/images/answer.png" alt="The workspace: the supplier agreement on the left with the cited lines highlighted on page 2; on the right, the question, the checked answer with its coral citation number and the list of sources.">
  <br>
  <sub>An answer, its citation, and the cited lines highlighted on the page.</sub>
</p>

## Try it in two minutes

1. Open the [live demo](https://sourcelens-app.vercel.app) and press **Try it with sample documents** under the tool card. It runs Cloudflare's Turnstile check in your browser, starts a guest session and opens a 7-page supplier agreement; a 10-page annual-report excerpt is added beside it. To sign in first, use **Get started**, then **Try as guest** or **Continue with Google**.
2. When the document header says **Ready**, ask in the **Chat** tab: `Within how many days must the Buyer pay an undisputed invoice?` Progress steps show while the answer is written and checked.
3. Click the coral citation number in the answer. The reader jumps to page 2 and highlights the cited lines.
4. Ask something the agreement does not say: `What discount does the Buyer receive for paying an invoice early?` The reply is an abstention that lists the closest passages, not a guess.
5. Open the **Flashcards** tab and press **Generate**. Each card's answer carries its own citations. **Slides** works the same way and downloads as a .pptx.
6. Add a source of your own: **New** in the top bar brings back the tool card. Drop a file, or paste a web page address or a YouTube link and press **Start**. A YouTube link first asks for permission to use Google Gemini's free tier, which writes the transcript.
7. In the **Library** (**All documents** in the sidebar), open a document's actions menu, choose **Delete permanently** and confirm. The receipt opens, completes once the purge has checked that everything is gone, and names the companies that received excerpts.

A guest gets 15 questions a day, 3 of them on the paid models, and all guests together share 25 paid questions a day; a Google account gets 30 and 10. A tool run counts as one question. Past the paid allowance the app asks before it uses free providers; for the built-in samples it may use them without asking. Page 7 of the sample agreement holds a planted instruction addressed to AI systems, which the document header flags.

## Features

| | |
|---|---|
| **Sources** | PDF uploads, plus Word, PowerPoint, text, Markdown, CSV and HTML files converted in the browser, pasted text, public web pages and PDF links, and public YouTube videos. Every source becomes a PDF, so it is cited, highlighted and deleted the same way. |
| **Tools** | Chat, Summary, Flashcards, Slides, AI Writer and Research. Every tool sentence passes the same checks as an answer; results can be copied or downloaded (.csv, .pptx, .md) and are not stored. |
| **Trust** | Code checks every sentence's citations, quote and numbers, a model from another family judges it, and a last query confirms the sources are still current. Citations are rebuilt from the database. |
| **Privacy** | Row-level security on every table, 404 for anything you do not own, logs without content, and every AI provider named. Free providers run only with your consent, or for the built-in samples. |
| **Deletion** | Confirming hides the document at once; a purge removes the file, pages, passages, embeddings, brief and every saved answer that cited it, then writes a receipt. |
| **Folders** | Group documents in the sidebar by dragging them, or with "Move to folder" from the keyboard. Deleting a folder leaves its documents unfiled. |

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/home.png" alt="The home: a top bar, the sidebar with chats, documents, tools and sources, and the tool card with the Chat, Summary, Flashcards, Slides, AI Writer and Research tabs, a dropzone and a paste box."><br><sub>The home and its tool card.</sub></td>
    <td width="50%" valign="top"><img src="docs/images/library.png" alt="The library: both sample documents, ready, with their pages read and the supplier agreement's warning about page 7."><br><sub>The library: what was read from each document.</sub></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/flashcards.png" alt="Flashcards on the supplier agreement: a card turned to its answer, whose citation highlights the source lines in the reader."><br><sub>Flashcards: every answer cites its lines.</sub></td>
    <td width="50%" valign="top"><img src="docs/images/slides.png" alt="Slides on the supplier agreement: a slide whose bullets carry citation numbers, with a download as PowerPoint."><br><sub>Slides, downloadable as PowerPoint.</sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/images/receipt.png" width="50%" alt="A deletion receipt: complete, with counts of the files, versions, pages, passages and saved answers removed, and the providers that received excerpts."><br><sub>A deletion receipt: counts and times, never content.</sub></td>
  </tr>
</table>

## How an answer is checked

Answers are not streamed token by token. The browser receives progress steps with real counts, then one result: a checked answer, an abstention or an error.

```mermaid
flowchart LR
  Q(["Question"]) --> R["Retrieve<br/>your active versions only"]
  R --> W["Write with citations<br/>each sentence names its units"]
  W --> C["Code checks<br/>IDs, quote, numbers"]
  C --> J["Independent judge<br/>another model family"]
  J --> D{"Anything<br/>supported?"}
  D -->|yes| L["Lifecycle recheck<br/>sources still current?"]
  L --> S(["Show<br/>citations rebuilt from the database"])
  D -.->|"no: one more round"| R
  D -.->|no| A(["Abstain<br/>closest passages, not an answer"])
  classDef shown fill:#E56A6B,stroke:#E56A6B,color:#0E081E
  class S shown
```

A **unit** is one sentence of a passage or one table row: the smallest thing a sentence can cite. The writer returns JSON in a fixed shape, each sentence with one to three unit IDs and a quote. Code then checks the format, that every ID exists, that the quote is in the cited text, and that every number in the sentence appears in the cited units or their headings. The judge sees only the question, the sentence and the text it cites, and keeps only what it labels "supported". A dropped sentence is never rewritten and shown. The tools run the same checks in plain code rather than on the graph.

The diagram is simplified: the graph has ten nodes (guard, plan, retrieve, select, write, check, judge, decide, recheck, reveal), drawn with every edge in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

The bounds are code (`packages/shared/src/limits.ts`, `apps/api/src/answer/bounds.ts`, `apps/api/src/tools/run.ts`):

- at most two retrieval rounds for an answer, and one for a tool;
- a 45-second deadline for the whole run;
- at most 8 model calls for one question, retries and fallbacks included (4 for a tool run);
- the run stops when the browser disconnects (`res.on("close")` in `apps/api/src/http/sse.ts`), and the signal reaches the model calls;
- no answer without an independent judge: if none is available the reply is the abstention `not_verified`, never a weaker check.

The price is latency: in the evaluation against the deployed API the median time to a checked answer was 5.3 seconds ([Tests and evaluation](#tests-and-evaluation)). That is the decision this project defends: trust is enforced by code, not by prompts, and nothing unverified is shown.

## The six needs, and where each is met

| Need, in the users' words | How it is met | Where to read it |
|---|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from." | Per-sentence citations, code checks, an independent judge, a lifecycle recheck; the quote shown is always stored text; abstention with the closest passages | `apps/api/src/evidence/`, `apps/api/src/answer/nodes.ts`, `apps/api/src/tools/check.ts`, `apps/web/components/answer/` |
| "My documents are private." | User ID from the verified token only; reads through a client scoped to the user, so row-level security applies; the secret key only in `adminClient()`; 404 for anything not yours; private bucket; content-free logs | `apps/api/src/http/auth.ts`, `apps/api/src/db/clients.ts`, `apps/api/src/lib/log.ts`, `apps/api/test/attack-tenancy.int.test.ts` |
| "I often upload a newer version. I can't have answers coming from the old one." | A new version is indexed while the old one answers, then swapped in one transaction; search reads only active versions; saved answers that cited a replaced version are labelled | `publish_version` and `recheck_sources` in `supabase/migrations/20261209000000_init.sql`, `apps/api/src/lifecycle/purge.ts` |
| "My files are long PDFs full of tables, not neat text." | Our own layout and table reconstruction over pdf.js, one citable unit per table row, a coverage report of what could not be read, resumable indexing up to 500 pages | `apps/api/src/ingest/`, `apps/api/src/jobs/ingest.ts` |
| "Half my documents were written by other people. I don't always know what's in them." | Document text is data, fenced off from fixed instructions; the models have no tools; code flags pages that address an AI; answers render without links, images or HTML | `apps/api/src/evidence/prompts.ts`, `apps/api/src/ingest/flags.ts`, `apps/web/components/answer/safe-markdown.tsx` |
| "When I delete something, I expect it to be gone." | Access ends in the same transaction as the click; a purge removes every derived row and file, checks storage is empty and completes a receipt; a storage trigger refuses late uploads | `start_document_deletion` in the init migration, `apps/api/src/lifecycle/purge.ts`, `supabase/migrations/20261210020000_storage_upload_guard.sql` |

<details>
<summary><b>The same six, in more detail</b></summary>

<br>

- **Trust.** A sentence must cite one to three units and pass, in order: a format check, a citation-ID check, a search for its quote in the cited text, a check that every number in it appears in the cited units or their headings, and a judge from a different model family. If a paid model's quote cannot be found, the whole cited unit is shown instead; a free fallback model's sentence is dropped. Survivors get citations rebuilt from the database (`buildAnswer`, called by `reveal` in `apps/api/src/answer/nodes.ts`). Files: `apps/api/src/evidence/layer1.ts`, `numbers.ts`, `canon.ts`, `judge.ts`, `decide.ts`.
- **Privacy.** A signed-in client can at most select its own rows and can never write. Files are read through signed URLs that last 300 seconds. Logs carry IDs, counts and timings; a string over 80 characters is replaced by its length. Two-account tests cover every route that takes an ID, and the import, tool and folder routes (`apps/api/test/`).
- **Versions.** `publish_version` swaps the active-version pointer, marks the old version superseded and queues its purge, in one transaction. `match_passages` (`supabase/migrations/20261210000000_v31_deltas.sql`) reads only the active version of a document that is not being deleted, and `recheck_sources` confirms every cited passage is still current just before an answer is shown. Labels: `apps/api/src/repo/conversation-dto.ts`.
- **Long PDFs and tables.** Lines, columns, headings and tables are rebuilt from text positions (`layout.ts`, `tables.ts`), a table is followed across a page break and given a confidence score, and each row is stored as `Header: value; Header: value`, so the number check compares an answer with that row. Imported tables (Word, CSV, HTML) are drawn as ruled grids that the same extractor reads back (`apps/api/src/imports/pdf-builder.ts`).
- **Untrusted documents.** Document text goes into the prompt inside a block bounded by a fresh random marker; the instructions are fixed text. Web pages are fetched by our server with private addresses refused before connecting and after every redirect (`apps/api/src/imports/safe-fetch.ts`), then reduced to their article. Flags show in the workspace (`apps/web/components/workspace/flag-line.tsx`).
- **Deletion.** The purge deletes saved answers that cited the document, passages and embeddings, pages, the brief and files, checks that storage is empty and completes the receipt with counts and the providers that received excerpts (`apps/web/components/receipts/`). Account deletion and guest expiry (7 days after the last visit) run the same purge.

</details>

## Architecture

```mermaid
flowchart LR
  B["Browser"] -->|pages| W["Web app<br/>Next.js on Vercel"]
  B -->|"bearer token: REST and SSE"| A["API<br/>Express on Vercel"]
  B -->|"signed upload URL"| S[("Supabase<br/>Postgres + pgvector, Storage, Auth")]
  A -->|"RLS client, admin client"| S
  A -->|"passages and queries"| E["Cloudflare Workers AI<br/>embeddings"]
  A -->|"zero retention, no data collection"| O["OpenRouter<br/>paid models"]
  A -.->|"only with consent, or for samples"| F["Free tiers<br/>Groq, Gemini, OpenRouter free"]
  S -->|"pg_cron, every 30 s"| A
```

TypeScript and ESM on Node 24, in npm workspaces: `apps/web`, `apps/api` and `packages/shared` (the Zod contracts both apps import; the web app never imports from the API). Versions are the ones pinned in the `package.json` files.

| Part | Built with | Runs on |
|---|---|---|
| Web | Next.js 16.5.1 (App Router), React 19.3.1, Tailwind CSS 4.3.3, shadcn/ui on Base UI; `@anaralabs/lector` 3.17.3 with `pdfjs-dist` 5.7.284 for the reader; `jszip` 3.10.2 to read Word and PowerPoint files in the browser; `pptxgenjs` 4.0.1 for the slides download | Vercel, `hnd1` (Tokyo) |
| API | Express 5.3.0, Zod 4.6.7; `pdfjs-dist` 6.5.438 for parsing; `pdf-lib` 1.17.1 to lay imported sources out as PDFs; `@mozilla/readability` 0.6.0 with `linkedom` 0.18.15 for web pages | Vercel, one Express function, `hnd1` |
| Answer graph | `@langchain/langgraph` 1.7.7, as a runtime only | inside the API |
| Model calls | AI SDK `ai` 7.1.3 with `@openrouter/ai-sdk-provider` 3.1.0, `@ai-sdk/google` 4.0.136, `@ai-sdk/groq` 4.0.93 | OpenRouter key capped at 5 US dollars a month; in the evaluation the writer was `openai/gpt-6-luna` and the judge `google/gemini-4-hydrogen` |
| Data | Supabase Auth (Google and guests), Postgres with pgvector, private Storage, pg_cron; `@supabase/supabase-js` 2.120.0 | Supabase Free, Tokyo |
| Embeddings | Cloudflare Workers AI `bge-small-en-v1.5`, 384 dimensions | Cloudflare |
| Tooling | Vitest 5.1.2, Biome 2.6.10, Playwright 1.65.2 | |

The parts a reviewer usually asks about (the bot check, the answer graph, the model chain and its fallbacks, jobs, imports, deletion and limits) are written up with file references in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<details>
<summary><b>Decisions and trade-offs</b></summary>

<br>

Full record: [docs/DECISIONS.md](docs/DECISIONS.md) section 1 and [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md) section 3.

- **Verify, then reveal.** No token streaming: the user waits a few seconds and gets only checked text.
- **Citations by unit ID in schema-bound JSON**, not a provider's own citation feature, so the same checks work with every provider.
- **Writer and judge from different model families.** A model family never marks its own work.
- **LangGraph is the runtime of the answer graph and nothing else.** Its ten nodes are plain functions `(state, deps) => Partial<State>` with unit tests and no framework imports; parsing, chunking, retrieval, ranking and verification are our own code; the models have no tools. There is no checkpointer, because it would copy retrieved text into tables that deletion would then have to purge. The only LangGraph import is in `apps/api/src/answer/graph.ts`, and `apps/api/src/answer/policy.test.ts` fails if another LangChain package is imported.
- **Every source becomes a PDF.** Office files, text, web pages and transcripts are laid out as PDFs by the API, so one extractor, one citation format, one highlight and one purge serve them all.
- **Exact vector search** over the caller's own rows, with no approximate index: a user's rows are few and nothing is missed.
- **A Postgres job table with leases** instead of a queue service: job state and the version swap live in one database, and no always-on worker is needed.
- **No tracing or analytics service:** traces copy prompts, and prompts contain document text.

</details>

<details>
<summary><b>Ingestion and plan limits</b></summary>

<br>

1. **Upload.** The browser asks the API for an upload slot and sends the file straight to the private Storage bucket through a signed URL. On completion the API checks the stored size and the `%PDF-` signature, records a SHA-256 and queues an `ingest` job. Imports (`POST /imports/text`, `/imports/url`, `/imports/youtube`) build the PDF on the server and queue the same job.
2. **Resumable steps** (`apps/api/src/jobs/ingest.ts`, pure functions in `apps/api/src/ingest/`): validate, extract with pdf.js (a checkpoint every 25 pages), chunk (prose aims at 320 tokens; table rows are kept whole) with the coverage report and instruction flags, embed in batches of 100, publish in one transaction.
3. **Slices and leases.** A runner invocation works until 30 seconds before the 300-second function limit, saves its cursor under a 330-second lease and chains the next slice. pg_cron posts to `/internal/jobs/run` every 30 seconds when work is waiting; a daily Vercel cron and a GitHub keep-alive are the backstop.

| Limit (`packages/shared/src/limits.ts`) | Signed in with Google | Guest |
|---|---|---|
| File size | 50,000,000 bytes | 20,000,000 bytes |
| Pages per document | 500 | 150 |
| Documents (samples not counted) | 10 | 3 |
| Questions per day (of which on paid models) | 30 (10) | 15 (3) |
| Workspace lifetime | until deleted | 7 days after the last visit |

Imports add their own limits: 1,500,000 characters per text import, 10 MB per fetched page, 20 web imports and 10 YouTube imports an hour per user (`packages/shared/src/imports.ts`, `apps/api/src/routes/imports-remote.ts`).

</details>

## Privacy and providers

Every party that receives document text is named here, with the terms recorded in [docs/DECISIONS.md](docs/DECISIONS.md) section 2.6 in December 2026. They are the providers' own terms; we cannot verify them. The app's Privacy page names the same parties.

| Party | Receives | Terms recorded |
|---|---|---|
| Supabase (Tokyo) | Files, extracted text, passages, embeddings, conversations, accounts | Free plan: no backups; logs kept 1 day |
| Vercel (Tokyo) | Everything the API processes, in memory only | Our logs hold no content |
| Cloudflare Workers AI | Every passage at indexing and every search query | Zero retention for synchronous requests; no training |
| OpenRouter, paid key | The question, recent turns, the selected passages, draft sentences for the judge | Every request sends `zdr: true` and `data_collection: "deny"`; no training. Some upstreams (OpenAI, Google Vertex) may keep text to detect abuse; Google keeps flagged prompts up to 90 days |
| Groq and OpenRouter free models, after consent or for samples | The same kinds of text | No training; Groq may keep logs up to 30 days |
| Google Gemini free tier, behind its own consent | Questions and excerpts, and the links of YouTube videos you add | Google may use the text to improve its products, and human reviewers may read it |

- **Your files and links.** Word, PowerPoint, text, Markdown, CSV and HTML files are converted in your browser: the original file never leaves your device, only the text blocks read from it. A web page is fetched by our server, never by a model. A YouTube link goes to Gemini's free tier only after you allow it, and only in countries where that tier may be used (`apps/api/src/llm/eligibility.ts`, which leaves out the EEA, Switzerland and the UK); the receipt of that video then lists Google.
- **Consent.** Free providers run only after an opt-in: one switch for Groq and OpenRouter free models with an "18 or older" confirmation, and a separate switch for Gemini that relays Google's terms. Consent counts only for the version of the text you saw. When every document in scope is a built-in sample, free providers may answer without it and receive no conversation history.
- **Fallbacks.** Paid models come first: the writer is `openai/gpt-6-luna` with `anthropic/claude-haiku-5.5` behind it, the judge `google/gemini-4-hydrogen` with `google/gemini-3.1-flash-lite` and Haiku behind it. Free models (Gemini, an OpenRouter free model, Groq) come after those, and only with consent or for the samples. The judge is always from another model family than the writer; when none is available the reply is "The answer could not be checked". The order, what triggers each fallback and the circuit breakers are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), section 4.
- **Provenance.** Every answer and tool result shows which provider and model wrote it and which checked it.
- **What deletion cannot reach.** Copies you downloaded, and text a provider kept under its own terms: abuse-monitoring copies at OpenRouter's upstreams, Groq's logs, and everything sent to Gemini's free tier. Each receipt names the companies that received excerpts of the deleted document.

## Running costs

The whole model budget is one OpenRouter key with a limit of 5 US dollars a month. On 10 December 2026 it had used 0.47: 0.21 in production (143 model calls) and the rest in local testing and screenshots. Hosting, the database, embeddings and the free fallback providers cost nothing.

| One run | Measured cost (US dollars) |
|---|---|
| A chat question, answered | 0.003 to 0.006 |
| A chat question that ends in "not found" | usually under 0.001 |
| Summary, Flashcards or Slides | 0.017 to 0.027 |
| AI Writer or Research | 0.006 to 0.008 |
| A Document Brief, once per uploaded document | about 0.019 |

About three quarters of a run is the judge: it is priced at 1.50 and 7.50 dollars per million tokens in and out, against 0.10 and 0.50 for the writer (`apps/api/src/llm/models.ts`). Independent checking is what the money buys.

Three guards in code keep a public demo inside the budget (`apps/api/src/llm/budget-math.ts`; defaults in `apps/api/src/llm/config.ts`):

- **A daily cap of 1 dollar.** That is about 250 chat questions, or about 45 Summary, Flashcards or Slides runs, a day. At the cap, paid answering stops until 00:00 UTC; people who allowed free providers carry on with those.
- **Economy mode below 1 dollar left on the key.** The judge changes from Gemini 4 Hydrogen to Claude Haiku 5.5, still a different model family from the writer, and no new Document Briefs are written. The writer and every check stay the same.
- **A floor at 0.25 dollars left.** Paid calls stop until the key's limit resets with the new month.

Before every paid call the app also checks that the worst-case price of that call fits under both the cap and the floor. Per person, a Google account gets 10 paid questions a day and a guest 3, and all guests together share 25, so a few visitors cannot use up the day. A month's 5 dollars is therefore about 1,000 chat questions, or about 200 Summary, Flashcards or Slides runs, or a mix of the two.

## Run it locally

You need Node 24, Docker (for the local Supabase stack), an OpenRouter API key with a credit limit set, and a Cloudflare account ID and API token with Workers AI access.

```bash
npm install
npx supabase start                    # local Postgres, Auth and Storage in Docker, migrations applied
node scripts/write-local-env.ts       # writes .env.local and apps/web/.env.local from `supabase status`
# copy .env.example to .env and fill in OPENROUTER_API_KEY, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN
npm run build -w @sourcelens/shared   # compiles the shared contracts the next command imports
npx tsx --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/seed-samples.ts
npm run dev                           # shared types (watch), API on :4000, web on :3000
```

Open <http://localhost:3000> and use **Try as guest**; Google sign-in is not configured in the local stack. YouTube imports also need `GEMINI_API_KEY`, and locally `FREE_TIER_GEO_OVERRIDE` (a two-letter country code, since there is no Vercel country header). The API checks its environment on first use and names a missing variable without printing any value (`apps/api/src/config/env.ts`). Paid model calls stay off until OpenRouter reports a credit limit for the key; until then asking says "Asking is paused."

| Command | What it does |
|---|---|
| `npm run check` | Typecheck, lint (Biome) and unit tests (Vitest), API and web. No network, no database. |
| `npm run test:integration` | Two-account tests against the local Supabase stack, model and embedding calls mocked (`AI_MOCK=1`). Stop `npm run dev` first: its job loop shares the database. |
| `npm run eval -- --target local` | The golden set against a running local API; spends on your OpenRouter key ([eval/README.md](eval/README.md)). |
| `npx supabase db reset` | Re-applies every migration to the local database. |

## Deployment

- **Two Vercel projects from this repository:** the web app (Root Directory `apps/web`) and the API (Root Directory `apps/api`), both on Node 24 in `hnd1` (Tokyo), next to the database. Each `vercel.json` installs and builds from the repository root (`npm run build:web`, `npm run build:api`), because both need `packages/shared`.
- **The API is built from compiled output.** `npm run build:api` compiles with `tsc`, and `apps/api/vercel.json` sets `"outputDirectory": "dist"`, so Vercel's Express preset runs `dist/index.js`. Its own TypeScript pass resolved imports as CommonJS and rejected a valid ESM import; the fix was checked by running Vercel's builder in a Linux container. The function has a 300-second limit and cancellation support.
- **Migrations** live in `supabase/migrations` and are pushed with `npm run db:push`; nothing migrates at runtime, and an applied migration is never edited. All five files were applied to the hosted project on 10 December 2026, the fifth (`20261210030000_sources_and_folders.sql`, source kinds and folders) before the redesign was deployed.
- **Secrets, by name only.** API: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `WEB_ORIGIN`, `API_PUBLIC_URL`, `JOB_RUNNER_SECRET`, `CRON_SECRET`, `OPENROUTER_API_KEY`, `OPENROUTER_FREE_API_KEY` (optional, used only for `:free` models, and not set in production), `GEMINI_API_KEY`, `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`. Web: the five `NEXT_PUBLIC_*` names in `apps/web/.env.example`. Supabase Vault: `job_runner_url`, `job_runner_secret`. GitHub Actions: `CRON_SECRET`, `KEEPALIVE_URL`. Placeholders and defaults are in `.env.example`.
- **Keep-alive.** `.github/workflows/keepalive.yml` calls `/internal/cron/tick` every 6 hours and Vercel cron once a day, so the free database is not paused for inactivity.
- **Trial hosting.** The plan was Vercel's free Hobby plan; the projects run on a 14-day Pro trial that started on 10 December 2026, because the author's Hobby account had almost no compute allowance left. The live demo may stop after about 24 December 2026; the app still runs locally with the commands above.

## Tests and evaluation

- **Unit tests** (`npm run check`, 1,131 tests in 73 files, all passing on 10 December 2026; next to the code in `apps/api/src`, `apps/web/lib`, `apps/web/components` and `eval`): layout, tables, chunking and coverage; the quote matcher, the number check and the judge's verdicts; every answer-graph node; the provider chain, budget and consent rules; the import converters (Word, PowerPoint, Markdown, CSV, HTML), the PDF builder and the address guard; the tool checks and exports.
- **Integration tests** (`npm run test:integration`: 298 passed in 27 files on 10 December 2026, and 1 skipped, the scan of a captured log that runs only when `ATTACK_LOG_FILE` is set; `apps/api/test/*.int.test.ts`, local Supabase, two real accounts, no provider called): every route that takes an ID answers 404 to the other account, and the imports, tools and folders have two-account tests of their own; a user token reaches no other account's rows or files; replacing, cancelling and deleting, including deletion during indexing; purges, receipts, account deletion and guest expiry.
- **Adversarial tests** (files named `attack-*`, written by a separate review pass against the finished code): fabricated and stitched quotes, a claim that differs by one number, a dropped minus sign, digits of other scripts, look-alike characters, a judge of the writer's own family, planted instructions, the deadline, disconnects, documents that change mid-answer, and a scan of the logs for content.

**Measured on the deployed API, 10 December 2026, at commit `66275af`.** This is the code before the redesign: the evaluation predates the tools and the imports. Since then the answer path was refactored to share its guard and checks with the tools (commit `d2140c3`), and the evaluation has not been run again.

The golden set (`eval/golden.json`) has 30 questions: 9 prose, 6 table and numeric, 3 that need two passages, 3 on versions, 6 unanswerable and 3 injection probes. `npm run eval` asks them through the real API and scores gates set in advance. Full run (`eval/results/20261210T101947Z.md`): 22 answered, 8 abstained, no errors, 0.12 US dollars.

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

<details>
<summary><b>What the run showed beyond the gates, and the production smoke test</b></summary>

<br>

- **The two wrong refusals** (`table-01`, `table-02`) are on a balance sheet that crosses a page break. The rows are stored correctly; the writer's sentence added a detail the cited row does not state (the year from the question, or the group label "non-current", which sits on its own row), and the checks dropped it. The user saw "I could not find this in your documents", which is also the wrong message for that case.
- **One answer was in the wrong language.** `prose-01`, asked in English, was answered in Spanish, with the right figure and a valid citation. No check looks at the language of a sentence.
- **A first three-question run** (`eval/results/20261210T100423Z.md`) refused two of three answerable questions because the writer repeated the year from the question. The instruction that a sentence may not add a year, figure, name or subject from the question (commit `66275af`) fixed both.
- **The first-event gate fails as measured:** 0.54 to 1.28 seconds, from a client in India to a function in Tokyo.
- **The AI's own reading of all 30 results** (not the human spot check): 27 as expected, 2 wrongly refused, 1 right but in the wrong language.
- **Production smoke test, same day, by script:** guest sign-in; both samples indexed in 9 seconds through the deployed job runner; two questions answered in 5.4 and 6.1 seconds, each with one exact citation (prose on page 2, a table figure on page 6); account deletion accepted and the account gone about 4 seconds later. The Turnstile widget on the live sign-in page did not complete in an automated browser, so the guest button stayed disabled there; the click-through was done against a local API connected to the hosted database.
- **The review behind the attack tests** found 20 issues: 2 high, 7 medium and 11 low. The two high ones, a wrong quote for a citation spanning two passages and an upload link that still worked after deletion, are fixed with tests (`apps/api/src/answer/attack-trust.test.ts`, `apps/api/test/attack-tenancy.int.test.ts`).

</details>

## What is not done

- **AI Detector.** Left out on purpose: its verdict cannot be checked against a source.
- **Text in non-Latin scripts.** Imported sources are laid out with the PDF standard fonts, which draw Windows-1252 characters only, so a file, paste or web page where more than 20% of the characters cannot be drawn is refused. The embedding model is English-only as well.
- **Whole-document questions in Chat.** Chat treats every question as a lookup. Summary, Flashcards and Slides read an even spread of the document that fits the model's budget, not every passage of a long document.
- **Tool results are not saved.** They stay in the browser until you leave or regenerate; copy or download what you want to keep.
- **No Document Brief for the samples**, and no duplicate detection across documents (a replacement identical to the active version is detected).
- **No end-to-end tests in the repository.** `npm run test:e2e` is defined, but there is no Playwright configuration or test file; browser flows were walked with scripts kept outside the repository.
- **Left out on purpose:** sharing between accounts, web search or any model tools, OCR of scanned pages (they are detected and reported), AI transcription of low-confidence tables, email and password sign-in, resumable uploads, a light/dark switch.
- **Tried with real providers only once, on a local stack, and not measured:** on 10 December 2026 the five tools ran on the paid models and on the free chain (Groq, Gemini and OpenRouter free models), web page, Markdown and Word imports were indexed and asked about, and the web page got its Document Brief. All 147 citations checked over HTTP quoted the stored text exactly; the run found four limits that were too tight for the tools (three output-token caps and the number of citations the writer's parse accepted for one sentence), since raised. Timings come from one or two runs each.
- **The YouTube import depends on Gemini's free tier, which is often overloaded.** On 10 December 2026 four imports in a row ended with Gemini's "high demand" error (503). The import now tries up to four times, with pauses of 3, 8 and 15 seconds; in a later check of its transcription step with the real provider (outside HTTP, without the database), the first attempt got a 503 and the second wrote the transcript, 55 seconds in all. Late that day one import then ran end to end through the app on a local stack with the real provider: a 3-minute talk was transcribed on the first attempt in 11 seconds and indexed, and a question about it was answered with exact citations. That is a single run; no YouTube import was run on production in these checks. The 120- and 500-page indexing checks were not run, and the evaluation's human spot check was not done.

<details>
<summary><b>Known weaknesses and the biggest risks</b></summary>

<br>

- The bot check on guest sign-in is not enforced on the server yet. The Turnstile widget runs in the browser and its token goes to Supabase Auth with the sign-in, but Supabase's own CAPTCHA setting was still off for the hosted project on 11 December 2026 (`scripts/configure-supabase.ts --captcha` turns it on), so a script that skips the widget can still start a guest session. What bounds such a script: Supabase's hourly limit on anonymous sign-ins per address, the guest quotas, the 25 paid questions a day shared by all guests, and the 1-dollar daily cap.
- The free fallback chain is fragile. Measured on 10 and 11 December 2026: every configured free model exists, and with both consents the chain answered chat questions and ran all five tools on a local stack (Gemini's free tier writing, Groq judging), every citation exact. But Groq's default judge is limited to about 1,000 tokens a minute on this key and sometimes returns invalid JSON, Gemini's free tier answers 503 in bursts, and two local tool runs failed (one hit the deadline, one could not be checked). Production has no OpenRouter free key, so without the Gemini consent its free tier is Groq alone, about one free run a minute for all users: there, one free chat answer and a Summary succeeded, a second chat could not be checked and Flashcards found no writer. The OpenRouter free key used locally reports 50 free requests a day, while the code assumes about 1,000 (`apps/api/src/llm/models.ts`), and one 429 closes that key until its reset. A failed free run ends in an honest "unavailable" or "could not be checked", never in an unchecked answer ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), section 4.7).
- Saving an answer takes several database calls with a compensating delete, not one SQL transaction (`apps/api/src/repo/answers.ts`).
- The web app's Content-Security-Policy is report-only until `CSP_MODE` is `enforce`, and the prerendered public pages allow inline scripts (`apps/web/lib/security/csp.ts`); those pages show no document text.
- With asymmetric signing keys, a session signed out elsewhere is accepted on ordinary routes until its token expires, up to an hour; account deletion asks the Auth server first (`apps/api/src/http/auth.ts`).

1. **A wrong answer that looks supported.** The judge is a model and can be wrong; a sentence can be quoted faithfully and still mislead out of context.
2. **Refusing too much.** The checks are strict on purpose, so an answerable question can end in an abstention (2 of 24 in the evaluation).
3. **A table misread without anyone knowing.** The confidence score catches ragged tables; a cleanly misaligned one could pass.
4. **Several companies receive passages.** Their terms are recorded, not verified, and Gemini's free tier may train on what it receives.
5. **Prompt injection is unsolved in general.** The defence is structural (no tools, fixed control flow, checked output), not a proof.
6. **Thin foundations.** Trial hosting, a free database that pauses after a week without activity, and a model budget of 5 US dollars with a 1-dollar daily cap that a determined visitor can use up for everyone.

</details>

## How AI was used

SourceLens was built with Claude Code. Parallel agents each owned one part of the tree (the API platform, ingestion, the model layer and answers, the web app, and later the imports, tools, folders and the redesign), with review passes and adversarial test passes whose findings went to fixing passes. The owner set the scope from the brief, made the decisions recorded in [docs/DECISIONS.md](docs/DECISIONS.md), supplied the brand kit and reviewed the results. Commits made with the AI carry a `Co-Authored-By` trailer.

The setup the agents worked from is in the repository: [CLAUDE.md](CLAUDE.md) (stack, commands, the invariants no task may break), [docs/DECISIONS.md](docs/DECISIONS.md), [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md), [docs/DESIGN.md](docs/DESIGN.md) and the brand kit's [BRAND.md](sourcelens-brand-kit/sourcelens-brand/BRAND.md). The instructions the product sends to models are fixed text in `apps/api/src/evidence/prompts.ts`, `apps/api/src/answer/prompts.ts` and `apps/api/src/tools/prompts.ts`.

[docs/ai-log.md](docs/ai-log.md) lists 67 real mistakes the AI made, how each was caught and what changed. One example: the first commit swept up half-written files from agents that were still running, caught by comparing the commit time with the agents' run times.
