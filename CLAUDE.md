# SourceLens

Private document Q&A. Every sentence of an answer is checked against its source before it is shown. Built for the ViralLens take-home, "Chat With Your Documents". The brief decides scope: six user needs (trustworthy answers with sources, privacy, versions, long PDFs with tables, untrusted documents, real deletion).

Read first, in this order of precedence:

1. `docs/DECISIONS.md`: V3.1 decision record. It overrides the guide on models, hosting, embeddings, jobs, citations, budget and environment.
2. `docs/IMPLEMENTATION.md`: the build contract. Sections 4 to 14 are binding except where `DECISIONS.md` overrides them.
3. `docs/DESIGN.md`: before any interface work.
4. `docs/ai-log.md`: add to it whenever you were wrong (see "AI log").

`docs/ARCHITECTURE.md` describes what was built, part by part, with the files to read. It decides nothing: where it and the code differ, the code is right.

## Stack

- TypeScript everywhere, ESM, Node 24. npm workspaces: `apps/web`, `apps/api`, `packages/shared`.
- Web: Next.js 16 App Router, Tailwind 4, shadcn/ui on Base UI with the Sera style. Hosted on Vercel (a Pro trial team until 24 Dec 2026; see `docs/DECISIONS.md` 2.3).
- API: Express 5, deployed as one Vercel Function built from compiled output (`npm run build:api`, then `apps/api/dist`; see `apps/api/vercel.json`); ingestion runs as resumable job steps. Locally `npm run dev` runs everything.
- Data: Supabase Free (Auth with Google and guests, Postgres with pgvector, private Storage, pg_cron).
- Models: Vercel AI SDK with OpenRouter as the primary provider. Gemini, Groq and OpenRouter free models are fallbacks that run only after the user opts in. Embeddings: Cloudflare Workers AI `bge-small-en-v1.5` (384 dimensions).
- Orchestration: LangGraph.js, as the runtime for the answer graph and nothing else.

Exact versions are in `package.json` files and `docs/DECISIONS.md`.

## Commands

| Command | Use |
|---|---|
| `npm run dev` | Shared types (watch), API on :4000 and web on :3000 together |
| `npm run check` | Typecheck, lint, unit tests. Must pass before a task is called done. |
| `npm run test:integration` | Two-account isolation and lifecycle tests against local Supabase |
| `npm run test:e2e` | Playwright flows and screenshots (defined; no Playwright configuration or test file is in the repository yet) |
| `npm run eval` | Golden-set evaluation |
| `npx supabase start` / `npx supabase db reset` | Local Supabase (Docker) / re-apply migrations |

## SourceLens brand

The brand kit is in `sourcelens-brand-kit/sourcelens-brand/`. Its `BRAND.md` is the source of truth for the logo, colours and type; `docs/DESIGN.md` applies it to the app.

- Logo: always use the shared Logo component (`apps/web/components/brand/`). Never retype the wordmark as text, and never edit the SVGs.
  - `on-dark` on #0E081E and near-night surfaces, `on-light` on white, `mono` on any other colour.
  - Minimum height 24 px for the full logo, 20 px for the mark.
- Colours: use the role tokens (mapped from the kit's `--sl-*` variables), not raw hex values.
  - Background #0E081E (dark is the default theme). Primary #7D2ED6, hover #3507C3. Accent #E56A6B.
  - Violet and indigo are not text colours on the night background. Links on dark are #B486E7.
  - Text on coral is #0E081E. Coral marks cited passages and citations. It is never an error colour.
- Type: Outfit 600 with -0.02em tracking for headings, Inter for body.
- Ask before adding a brand colour, changing the logo, or introducing status colours.

## Invariants

A change that breaks one of these is wrong, whatever the task says. Stop and ask.

**Tenancy**

1. The user ID comes from the verified token. No route, function or SQL takes an owner ID from the client.
2. User reads go through the request-scoped client, so row-level security applies.
3. The secret key is used only through `apps/api/src/db/clients.ts` `adminClient()`, in repository and job modules. Every statement filters by `owner_id`.
4. Anything the caller does not own returns 404.
5. A new table ships with RLS and a two-account test in the same commit.

**Answers**

6. Nothing unverified reaches the browser. Order: mechanical checks, the judge, the lifecycle recheck.
7. No citation, no sentence. Titles, page numbers and quotes shown to the user are resolved from the database, never taken from model output.
8. Code decides control flow. The model has no tools. No model output chooses a user, a document, a scope or the next step.
9. Bounds are code: at most two retrieval rounds, a 45-second deadline, abort when the client disconnects.
10. Never weaken verification to recover from an error or a weaker fallback model. Fail with an honest state.

**Documents**

11. Document text is untrusted data. It is never placed in instructions and never changes behaviour.
12. Search only the active version of a document that is not being deleted.
13. Publishing a version and starting a deletion are each one transaction (SQL functions in the migrations).
14. Deletion purges files, pages, passages, embeddings, the brief and every saved answer that cited the document, then writes a receipt.

**Database**

- All five files in `supabase/migrations/` (init, v31_deltas, requeue_guest_expiry, storage_upload_guard, sources_and_folders) are applied to the hosted project (10 Dec 2026). Never edit an applied migration. Every schema change goes in a new migration file with a later timestamp. Apply it locally with `npx supabase migration up` or `npx supabase db reset`.

**Privacy**

15. No document text, question, answer, token or signed URL in logs, errors, analytics or traces. Log IDs, counts, timings and verdicts (`apps/api/src/lib/log.ts`).
16. Providers: OpenRouter requests deny data collection. Free fallback providers (which may keep or review content) are used only when the user has opted in, or for built-in sample documents. Every answer records which provider and model wrote and checked it. No tracing service.
17. Never read, print or commit `.env` files. `.env.example` holds placeholders only.

**Rendering**

18. Answers render through the allow-listed Markdown component: no images, no links, no raw HTML.

## Boundaries

- LangGraph is a runtime. Do not import `langchain`, `@langchain/community`, `@langchain/textsplitters` or a LangChain provider package. No checkpointer. Parsing, chunking, retrieval, ranking and verification are our own code.
- Graph nodes are plain functions `(state, deps) => Partial<State>` with no framework imports and a unit test each.
- `apps/web` never imports from `apps/api`. Shared types and Zod schemas live in `packages/shared`.
- Relative imports inside `apps/api` and `packages/shared` end in `.js` (NodeNext ESM).
- A new dependency needs one sentence in the commit body on why nothing already installed does the job.
- Interface libraries: only those in the "Use" column of `docs/IMPLEMENTATION.md`, section 14.4.
- One key per provider (`docs/DECISIONS.md` D26): one OpenRouter account (keys A and B), one Groq organisation, one Gemini key from one project. No key lists, rotation, pools or extra accounts. `config/env.ts` rejects a provider key that contains a comma or whitespace.

## How to work

- **Model calls.** Read `docs/DECISIONS.md` sections 3 to 5 and the installed AI SDK docs before writing or changing one. Do not write SDK calls from memory: AI SDK 7 differs from older versions.
- **Interface.** Read `docs/DESIGN.md`. Use the shadcn skill and MCP server for component APIs. On Base UI, composition uses the `render` prop, not `asChild`.
- **Next.js.** If unsure of an API, read the bundled docs in `node_modules/next/dist/docs/`. Session refresh lives in `proxy.ts`, not `middleware.ts`.
- **Libraries.** When an API misbehaves, read the installed version's documentation. Training-time knowledge of these libraries is often out of date.
- **Tests first** for anything that touches tenancy, lifecycle or verification.
- **Commits.** Small, one concern each, present-tense subject. Commit only when asked.
- **Honesty.** Say what you did not verify. Never report a test, benchmark or evaluation result you did not run.

## Definition of done

- `npm run check` passes.
- API changes: integration tests for the touched routes pass with two accounts.
- Interface changes: screenshots at 390, 768 and 1440 px looked at, keyboard pass done, `web-design-guidelines` review clean.
- Documentation updated where behaviour changed.

## AI log

When you get something wrong and it is caught, by a test, a type error, a review, the user or yourself, add an entry to `docs/ai-log.md` in the same session: date, what was wrong, how it was caught, the fix, the commit. Real entries only. Never invent or embellish one; the submission depends on this log being true.
