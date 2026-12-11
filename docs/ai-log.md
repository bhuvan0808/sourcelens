# AI log

Places where the AI (Claude, working in Claude Code) was wrong, how it was caught and what changed. Real entries only, newest last.

## 2026-12-09 · Diagrams drawn on top of each other in the planning PDF

- **What was wrong.** The script that turns the implementation guide into a PDF rendered all Mermaid diagrams with `mermaid.run()`. Mermaid's default element IDs come from `Date.now()`; under headless Edge's virtual time two diagrams received the same ID, so the deletion state diagram was drawn inside the answer-workflow diagram and its own figure printed blank.
- **How it was caught.** Visual check of rendered PDF pages: page 20 showed a stray state diagram, and page 25's figure was empty.
- **Fix.** Render diagrams one at a time with `mermaid.render()` and explicit IDs, and set `deterministicIds: true`.

## 2026-12-09 · The fix above introduced a race that blanked every diagram

- **What was wrong.** After moving `mermaid.initialize({ startOnLoad: false })` below an `await` (to load the ELK layout first), Mermaid's own auto-start fired on window load and began processing the same `pre.mermaid` elements. `render()` clears its container first, so the build script read empty source text and every diagram failed with "No diagram type detected".
- **How it was caught.** The PDF text check flagged "DIAGRAM FAILED TO RENDER" on four pages; the error text showed an empty diagram source.
- **Fix.** Call `initialize` before any `await`, and give the source blocks a class Mermaid's auto-start does not look for (`diagram-src`). Two consecutive builds then produced identical output.

## 2026-12-09 · Wrong shadcn preset name

- **What was wrong.** The AI ran `shadcn init -p base-sera`, assuming the preset name combined the base library and the style.
- **How it was caught.** The CLI rejected it: "Invalid preset: base-sera. Available presets: nova, vega, maia, lyra, mira, luma, sera, rhea".
- **Fix.** `shadcn init -b base -p sera`; the generated `components.json` records the style as `base-sera`.

## 2026-12-10 · A "scaffold" commit that contained half-written agent files

- **What was wrong.** The AI made the first commit (`3269d32`, "Add SourceLens scaffold…") at 00:44 while three build agents were still writing files: the web foundation (running since 00:18), and the API's account and document routes (running since 00:28). `git add` picked those files up mid-edit, so the commit holds code that no one had reviewed or tested, under a message that describes only a scaffold. Seven of its API files changed again before those agents finished.
- **How it was caught.** Before the next commit, the AI listed the first commit's files with `git show --stat` and compared the commit time with the agents' run times.
- **Fix.** Commits now wait until the workflow that owns the files has finished and the AI has re-run the checks itself. The half-written files are completed in the commits after `3269d32`; history is not rewritten, because the branch is already public.

## 2026-12-10 · The decision record called four guide sections unchanged that it overrides

- **What was wrong.** The agent that wrote `docs/DECISIONS.md` listed guide sections 2, 11.1, 11.3 and 18.3 as "unchanged", although the record's own decisions change them. Coding agents use that list to decide which text binds them, so they would have built against rules the record had replaced.
- **How it was caught.** One of three independent review agents, each checking the record from a different angle, flagged it (issue 38 of 55 in the record's Verification log).
- **Fix.** The supersession lists were corrected, and section 2.6 ("Where data goes and what deletion cannot reach") was added to state the replacement rules in one place.

## 2026-12-10 · A day-1 check script crashed on exit on Windows

- **What was wrong.** The AI added a `--key-only` mode to `scripts/day1-openrouter.ts` that ended with `process.exit(0)` straight after a `fetch` to OpenRouter. On Windows (Node 24.16.0) the process printed its result, then aborted with a libuv assertion (`!(handle->flags & UV_HANDLE_CLOSING)`, `src\win\async.c` line 94) and exit code 127. The script's two early exits after `GET /api/v1/key` used the same pattern.
- **How it was caught.** The AI ran the mode and saw the assertion and the non-zero exit code.
- **Fix.** The script's work moved into functions that set `process.exitCode` and return; nothing calls `process.exit()` after a network call. The re-run exited with 0.

## 2026-12-10 · Two-column pages and wrapped table cells came out in the wrong order

- **What was wrong.** The first PDF layout code read a heading that spans both columns as a line of the left column, so the two-column sections of the sample annual report came out interleaved. In the report's governance table, cells that wrap onto a second line were read as a second column, which produced garbage text.
- **How it was caught.** The build agent inspected the analysis and the passages its code produced for the sample report.
- **Fix.** `apps/api/src/ingest/layout.ts` takes a full-width heading out of the column band and treats up to three wrapped lines between two table rows as part of the table (`56c881d`).

## 2026-12-10 · A table that starts at the foot of a page was not joined to its rows

- **What was wrong.** The sample annual report was said to contain a table that crosses a page break, but it had none. The real case, a table with only its header and one label row at the foot of a page, was not detected, so the table was not joined to its continuation on the next page.
- **How it was caught.** The build agent found it by inspection.
- **Fix.** `apps/api/src/ingest/index.ts` reads a page's last 8 lines together with the top of the next page, and `tables.ts` drops the header row repeated there; the sample was rebuilt with a balance sheet that runs across pages 6 and 7 (`56c881d`). With the join switched off, 3 tests fail.

## 2026-12-10 · A cancelled or timed-out PDF parse could end the process

- **What was wrong.** When an abort or the parse deadline cut a page short, the wrapper around pdf.js sometimes rejected before a handler was attached to the pdf.js promise. That left an unhandled rejection, which ends a Node process by default.
- **How it was caught.** The test runner reported the unhandled error in the build agent's new abort test, in 3 of 3 runs.
- **Fix.** One line in `apps/api/src/ingest/pdf.ts` attaches a handler to the promise (`56c881d`); the error then appeared in 0 of 3 runs.

## 2026-12-10 · A purge job could reach another account's usage records

- **What was wrong.** The document purge removed the document's ID from `model_usage`, a table with no owner column, without first confirming that the job's owner owns that document. A purge job naming another account's document would have removed that document's ID from the usage rows that mention it, and could have read the providers recorded there into the wrong deletion receipt.
- **How it was caught.** The build agent's own two-account integration test, "does not reach another owner's document through a forged job".
- **Fix.** `apps/api/src/lifecycle/purge.ts` changes `model_usage` and measures receipt counts only while `documents` has a row for that owner and document (`823550b`).

## 2026-12-10 · Agents working in parallel guessed at each other's judge prompt

- **What was wrong.** The build agent for the evidence checks first wrote the judge prompt as `[S1] STATEMENT` lines with a separate `CITED TEXT:` block, while the mock judge written by another agent reads `[n] STATEMENT:` and `[n] CITED TEXT:` lines; with the mock, every statement would have been judged against no cited text. A third agent's own mock counted statements with an `[S1]` pattern, found none in the real prompt, and every supported answer abstained.
- **How it was caught.** The first agent read the mock's code before writing its integration test. Six of the third agent's unit tests failed, and it printed the real prompt through a failing assertion.
- **Fix.** The prompt uses the per-line `[n] STATEMENT:` and `[n] CITED TEXT:` format (`e88ba31`), and the answer graph's mock matches it (`af411c8`).

## 2026-12-10 · A Gemini rate limit could have been mistaken for a spent daily quota

- **What was wrong.** The provider chain recognised a Gemini 429 reply without details by checking that its retry delay was 60 seconds. A per-minute 429 that carries quota details but no retry time also defaults to 60 seconds, so it would have been counted as a bare 429 and could have closed Gemini until Pacific midnight.
- **How it was caught.** The build agent's review of its own code.
- **Fix.** The classifier sets an explicit `bareGemini429` flag only on its rule for a 429 without details, and the chain reads that flag (`c587ea0`).

## 2026-12-10 · A document deleted during an answer produced an internal error

- **What was wrong.** When a document was deleted while a question was being answered, the abstention still listed closest passages from that document. Saving the turn then reported that the documents had changed, and the answer graph turned that into an `internal` error instead of an honest abstention.
- **How it was caught.** The build agent's integration test that deletes a document in the middle of an answer.
- **Fix.** The reveal step in `apps/api/src/answer/nodes.ts` rechecks the closest passages against the database before showing them, and if the save still reports a change it abstains without them (`af411c8`).

## 2026-12-10 · A source URL written from memory

- **What was wrong.** In the code comment for the list of countries where Gemini's free tier may be offered, the integration pass first cited `ai.google.dev/gemini-api/docs/available-regions`, a URL written from memory, instead of the source recorded with the verified list of 191 countries.
- **How it was caught.** The agent re-read the recorded list before running anything.
- **Fix.** The comment in `apps/api/src/llm/eligibility.ts` cites the recorded source, `aistudio.google.com/docs/available-regions`, fetched on 10 December 2026 (`c587ea0`).

## 2026-12-10 · The job runner's busy flag was cleared too early

- **What was wrong.** An earlier session of the integration pass changed the route that runs one slice of background jobs so that its "slice running" flag was cleared right after the slice started, not when it finished. In the integration test, which replaces the slice runner, a second request during the slice then got 202 instead of 204.
- **How it was caught.** The full integration run: 1 of 177 tests failed, "answers 202 and runs one slice that stops about 270 s from now locally; 204 while it runs".
- **Fix.** `apps/api/src/routes/internal.ts` clears the flag when the slice settles (`13fabb2`); the integration run was then 178 of 178.

## 2026-12-10 · An upload link issued before account deletion still stored a file afterwards

- **What was wrong.** A signed upload URL issued before an account was deleted still worked after the purge had finished and the user was gone. The file landed in the deleted user's storage folder, where no owner, row or job referred to it, so nothing would ever have removed it; a slow upload still in flight during the deletion would have ended the same way.
- **How it was caught.** A review agent was asked to attack tenancy and deletion. It wrote 36 tests in `apps/api/test/attack-tenancy.int.test.ts`: cross-account isolation held, and 7 tests failed, all on deletion or guest expiry. This one, which it rated high, is "an upload link issued before the deletion cannot store a file for the deleted account".
- **Fix.** A trigger on Supabase Storage's objects table accepts a file in the documents bucket only in the shared samples folder or under an active document owned by the user named in the path (migration `20261210020000_storage_upload_guard.sql`, `823550b`). The test now passes.

## 2026-12-10 · The same kind of link stored a file after a document's deletion receipt

- **What was wrong.** After one document was deleted and its receipt said complete, the upload URL issued when the document was created still worked and stored a file in the deleted document's folder. The document row was gone, so the file would have stayed until the whole account was purged, under a receipt that said the deletion was complete.
- **How it was caught.** The same review agent's test, "an upload link issued before the delete cannot put a file back after the purge", rated medium.
- **Fix.** The same storage trigger (`823550b`): it refuses uploads for a document from the moment its deletion starts, and after the purge the document row is gone. The test now passes.

## 2026-12-10 · A guest who came back could still be purged

- **What was wrong.** Guest workspaces are purged seven days after last use, by a job that a nightly cron queues. The purge checked only that the account was a guest, never when it was last seen, so a guest who returned after the job was queued but before it ran would have lost their documents and their account.
- **How it was caught.** The review agent's test, "does not purge a guest who came back before the queued expiry ran", rated medium. The build agent had listed the gap as not done; the test turned it into a failure.
- **Fix.** `apps/api/src/lifecycle/purge.ts` reads `last_seen_at` and keeps a guest seen within seven days, unless a purge of that account has already started; it then removes its own job row so the cron can queue the guest again later (`823550b`). The test now passes.

## 2026-12-10 · Four smaller deletion gaps from the same review

- **What was wrong.** A signed file link issued before a delete kept serving the PDF until the purge job ran or the link's 300 seconds passed. A deleted account's access token still got 200 from `GET /documents` and recreated rate-limit rows keyed by the deleted user's ID. The finished purge jobs' own rows still named the deleted document and the deleted account.
- **How it was caught.** Four tests in `apps/api/test/attack-tenancy.int.test.ts`, which the review agent rated low.
- **Fix.** `DELETE /documents/:id` removes the files as soon as the deletion is recorded (`13fabb2`, `823550b`), authentication answers 401 once the caller's profile row is gone (`27f81dc`), and a finished purge deletes its own job row (`823550b`, `56c881d`). All four tests now pass.

## 2026-12-10 · A verified quote was shown from the wrong passage

- **What was wrong.** When a sentence cited two passages and its quote was verified in the second, the citation applied the second passage's character offsets to the first. The user would have seen an unrelated slice of their own document ("s 1.25% of assets under management" for the quote "processed within ten business days"), labelled an exact match and highlighted in the first passage.
- **How it was caught.** A review agent was asked to attack the answer checks and wrote 109 probes, of which 14 failed. This one, rated high, failed as a unit test and again through `POST /ask`: "a quote matched in the second cited chunk is shown from that chunk, at that span".
- **Fix.** `apps/api/src/answer/nodes.ts` gives the verified span to the citation of the passage it was matched in, and every other citation shows its whole cited unit (`af411c8`). Both tests now pass.

## 2026-12-10 · The numeric check did not see numbers written in other digits

- **What was wrong.** The numeric check drops a sentence when a number in it is not in the text it cites, but it recognised only ASCII digits. A sentence giving a fee of 99% in full-width, Arabic-Indic, Devanagari or mathematical bold digits, citing text that says 1.25%, passed the check, which left only the judge between that claim and the browser.
- **How it was caught.** The review agent's test "a claim with a wrong number in full-width digits is dropped" and its three siblings, run with a judge scripted to approve; rated medium.
- **Fix.** `apps/api/src/evidence/numbers.ts` normalises the text and maps the decimal digits of any script to ASCII before it reads numbers (`e88ba31`). The tests now pass.

## 2026-12-10 · The numeric check accepted a dropped minus sign

- **What was wrong.** The cited text said "Net performance for the year was -5% after costs." and a sentence saying it "was 5% after costs" passed: the check compared signs only when the claim's own number was negative.
- **How it was caught.** The review agent's test, "a claim that drops the minus sign of the cited number is dropped", rated medium.
- **Fix.** Sign and percent sign must now match in both directions (`numbers.ts`, `e88ba31`). The check fails closed: it also drops honest rewordings such as "fell by 5%" for "-5%". The test now passes.

## 2026-12-10 · The answer path did not check which model actually judged

- **What was wrong.** The judge must come from a different model family than the writer. The answer path filtered judge slots by family but never looked at the model that actually replied, so a judge request answered by a model of the writer's family would have verified that family's own answer; the document-brief path did make the check.
- **How it was caught.** The review agent's test, "a judge whose reported model is of the writer's family does not verify an answer", rated medium.
- **Fix.** The judge step in `apps/api/src/answer/nodes.ts` compares the judge's slot family and reported model with the writer's families and, on a match, discards the verdicts, so no answer is shown (`af411c8`). The test now passes.

## 2026-12-10 · Five smaller gaps in the answer checks

- **What was wrong.** The numeric check accepted "1.25 dollars" for a cited "1.25%", and a number word in which one letter was a Cyrillic look-alike. The format check let through a right-to-left override character, which makes a browser draw 1.25 as 52.1, and a URL with a zero-width character inside it. When the writer reported insufficient evidence and a second search found nothing new, the abstention was labelled `insufficient_evidence` where the decision record says `not_found`.
- **How it was caught.** Tests in `apps/api/src/answer/attack-trust.test.ts`, written by the same review agent and rated low.
- **Fix.** `numbers.ts` requires the percent sign to match both ways and folds look-alike letters to Latin before it reads number words; `layer1.ts` refuses bidirectional control characters and also runs the format patterns on the text with invisible characters removed (both `e88ba31`). The answer graph remembers that the first round reported insufficient evidence (`af411c8`), and the tests now pass.

## 2026-12-10 · With the free allowance used up, a question started and then failed

- **What was wrong.** When paid models are paused and a user has used all of the day's free answers, nothing can answer, and the API should say so before it starts. Instead `POST /ask` opened a stream and ended it with `provider_unavailable`, with no reason and no retry time: the guard in front of the stream never looked at the free-answer allowance.
- **How it was caught.** A review agent was asked to attack budget and privacy and wrote 69 unit and 31 integration tests, of which 4 failed. This one, rated medium, expected 503 before any stream and got status 200 and a stream: "answers 503 budget_reached before the stream, and uses up no question".
- **Fix.** The guard reads the day's free-answer count when paid mode is off and answers 503 `budget_reached` with the paused reason and `Retry-After`, before any stream opens and before a question is counted (`apps/api/src/answer/policy.ts` in `af411c8`, `routes/ask.ts` in `13fabb2`). The test now passes.

## 2026-12-10 · The guard counted Gemini as available to callers who may not use it

- **What was wrong.** The function that tells the guard whether any free model can run took no caller, so it counted a Gemini slot even for a user without Gemini consent, or in a country where Gemini's free tier is not offered. With paid models paused, no OpenRouter key for free models (as in the local test environment that day) and Groq's writer closed by its circuit breaker, such a user's question would have started with no model able to run.
- **How it was caught.** The review agent's unit test, which composes the eligibility rule, that function and the guard as the route does: "Groq's writer circuit open, caller consented but not eligible for Gemini: 503 budget_reached, not a run with no slot". Rated medium.
- **Fix.** `anyFreeWriterOpen` in `apps/api/src/llm/budget.ts` counts a Gemini slot only for a caller who may use Gemini, and not at all when no caller is given (`c587ea0`); the route passes the caller's eligibility (`13fabb2`). The test now passes.

## 2026-12-10 · Two smaller gaps in the budget guard

- **What was wrong.** `anyFreeWriterOpen`, the function that tells the guard whether any free model can run, counted the slot of the OpenRouter key reserved for free models even when its configured model ID lacked the `:free` suffix, although the provider chain refuses to call such a slot. The development-only country override, `FREE_TIER_GEO_OVERRIDE`, was honoured with `VERCEL_ENV=production` when `NODE_ENV` was not production; the decision record says it is ignored whenever `VERCEL_ENV` is production.
- **How it was caught.** Two unit tests in `apps/api/src/llm/attack-budget-privacy.test.ts`, which the review agent rated low. It found no way to reach the second on the hosted app, because Vercel sets `NODE_ENV=production` on deployments.
- **Fix.** `apps/api/src/llm/budget.ts` requires the `:free` suffix and `apps/api/src/llm/config.ts` ignores the override whenever `VERCEL_ENV` is production (both `c587ea0`). Both tests now pass.

## 2026-12-10 · A capture made for the log privacy scan held no log lines

- **What was wrong.** The review agent that attacked budget and privacy captured the output of the integration suites in order to scan the logs for tokens, signed URLs, keys and document text. Its first capture held no log lines, because the test runner had hidden console output, so there was nothing in it to scan.
- **How it was caught.** The agent saw that the capture held no log lines before it scanned it.
- **Fix.** It re-ran the suites with logging on and `--silent=false`: 226 log events were captured and scanned, and none held a token, signed URL, key or fixture text. The scan test in `apps/api/test/attack-budget-privacy.int.test.ts`, which runs only when a capture file is supplied, fails on a capture that holds no log event (`40702d3`).

## 2026-12-10 · The public privacy page claimed more than the decision record supports

- **What was wrong.** The first draft of the public pages said "AI providers do not train on your text", which ignored the Gemini free tier that a user can switch on, and said that Supabase's logs hold no document text, which no project document states. It also named a hosting region the decision record had replaced, and carried a "checked on 9 December 2026" date that could not be confirmed for every term.
- **How it was caught.** The build agent re-read its copy against `docs/DECISIONS.md` before handing the pages over.
- **Fix.** The page reads "By default, no AI provider trains on your text", says only what SourceLens itself writes to its logs and URLs, and names Tokyo (Supabase `ap-northeast-1`, Vercel `hnd1`); the date was removed (`038e8d9`).

## 2026-12-10 · Both consent dialogs sent a request the API rejects

- **What was wrong.** Two build agents each built a consent dialog for the free fallback providers against the shared contract as it stood before the decision record's consent rules reached it, so both sent only `{ allowFreeFallback: true }`. The API by then also required the age confirmation and the current consent version, and answers 400 without them.
- **How it was caught.** The web integration pass, reading the API's consent code (`profiles.ts`) while it checked the screens against the shared contract.
- **Fix.** One shared dialog, `apps/web/components/consent/free-provider-consent.tsx`, sends the age confirmation, the consent version and, where Gemini is offered, the separate Gemini consent; the account screen and the conversation panel both use it (`df2737a`, `e748333`).

## 2026-12-10 · A setting placed too late to stop a content-security-policy violation

- **What was wrong.** Zod probes for `new Function` when it builds its first object schema, and the browser reported the probe as an eval violation of the content security policy on every page. A build agent switched Zod's compiler off in `apps/web/lib/env.ts`, but one violation per page remained, because the shared schemas are built before that file runs.
- **How it was caught.** The agent re-ran its Playwright check of the browser console after the change.
- **Fix.** The call moved to `apps/web/instrumentation-client.ts`, which runs before any other client code (`e93ee65`); the re-run showed 0 violations on all four public pages.

## 2026-12-10 · One build could send two different content security policies

- **What was wrong.** The session proxy read `CSP_MODE` when a request arrived, while the headers set in `next.config.ts` are fixed when the app is built. A build made with `CSP_MODE=enforce` and started without the variable sent two policies on `/sign-in`: the static one enforced, with `'unsafe-inline'` scripts, and the nonce one as report-only.
- **How it was caught.** The agent's own `curl` check of that combination.
- **Fix.** `next.config.ts` compiles the build's mode into the proxy (`e93ee65`); the same check then showed one enforced header with a nonce.

## 2026-12-10 · An unknown address under /sign-in got a policy that blocked its scripts

- **What was wrong.** The function that decides which pages get the nonce policy matched by prefix. An unknown address such as `/sign-in/xyz` got that policy while Next.js served the prerendered not-found page, whose inline scripts carry no nonce; in enforce mode all 9 were blocked and the page did not hydrate. The agent that set the policy up had listed the case as untested.
- **How it was caught.** A review agent loaded `/sign-in/xyz` in Playwright against a build made with `CSP_MODE=enforce`.
- **Fix.** `usesNonce` in `apps/web/lib/security/csp.ts` matches the six per-request routes exactly (`e93ee65`); the page then hydrated with zero violations.

## 2026-12-10 · A visitor who signed in from the landing page kept the looser policy

- **What was wrong.** A content security policy belongs to the document that was loaded. Links from the static pages to `/sign-in` and `/library` were in-place navigations, so a visitor who started on the landing page and signed in as a guest stayed under the marketing pages' policy, which allows inline scripts, for the whole session. The agent that set the policy up had reported this as open.
- **How it was caught.** The review agent's check of how a policy binds to a document. Its first fix then missed the footer's sign-in link, which is built from an array and not a literal `href`; listing the anchors in the built landing page showed the leftover.
- **Fix.** `apps/web/components/shell/document-link.tsx`, a plain anchor, is used in the header, the sign-in actions, the footer and the not-found and error pages (`038e8d9`). Playwright confirmed a new document with the nonce policy after each click.

## 2026-12-10 · Golden-set pages and quotes written without checking the page text

- **What was wrong.** In `eval/golden.json` two expected page lists were wrong: question two-03 listed pages [1, 2], taken from a passage's page range, although its fact "36" is only on page 1, and prose-03 listed only page [3] although its sentence starts on page 2, so a citation to the passage's first page would have been scored as a miss. Table rows in the notes were quoted as space-joined cells, which match neither the extracted text nor the stored passages.
- **How it was caught.** The author agent's own verification script, which found "36" only on page 1, and its reading of the raw page text at the page break. It noticed the misquoted rows itself, while planning a check of the quotes.
- **Fix.** The pages are [1] and [2, 3], the rows are quoted in their stored form, and a script confirmed all 48 quoted sentences in the extracted text (`97cb84b`).

## 2026-12-10 · Golden-set checks that were too strict in places and too loose in others

- **What was wrong.** The author agent first put values that a correct answer may quote into the forbidden lists, for example the 2025 comparative 448.0 and "44%", which is in the same source sentence as the expected 58%; correct answers would have been flagged as showing a wrong value. Other checks were too loose: prose-05 asks two things but checked only "45", so "45 days from receipt" would have passed, and table-05 did not forbid "5%" because a note wrongly assumed the matcher would find it inside "98.5%".
- **How it was caught.** The first group on the author's own review, before any run. The second by a separate verification agent, which ran the matcher and tried one plausible correct and one plausible wrong answer per item.
- **Fix.** The author removed those values from the forbidden lists; prose-05 now expects "45" and "end of the month", and table-05 forbids "5%" and "20%" (`97cb84b`). A few look-alike values that a correct answer could quote as context, such as 14.2 on table-02, were left in the forbidden lists on purpose because they detect the row and version traps, so a hit on one of them needs a human look.

## 2026-12-10 · A verification script raised seven false alarms against correct golden-set facts

- **What was wrong.** The verification agent's script joined the text runs of a PDF page with no separator, so table cells ran together ("6Dashboard prototype15 July 202738,000.00") and seven correct table facts were reported as missing from their stated pages. Its first fix was a string replacement that matched nothing; it re-ran the check without confirming the edit and got the same false alarms a second time.
- **How it was caught.** The agent read the raw text of page 7 before touching the golden set, and found the script line unchanged when it searched for it.
- **Fix.** The script now joins runs with a separator, and no golden item was changed on the false alarm. The script is a scratch file and is not in the repository.

## 2026-12-10 · The evaluation's spend cap had two gaps

- **What was wrong.** The evaluation runner checked its spend cap only before each question, so after the cap had stopped the asking it would still have created the next test user and indexed that user's documents. It also measured spend only from rows created after the run's start by the local clock, so a skewed clock could have left rows out and under-counted.
- **How it was caught.** The runner's author found the first while tracing the cap rehearsal before running it, and the second on review; neither was seen in a run.
- **Fix.** `eval/run.ts` checks the budget before each user is created, and holds the cap against the larger of the window total and the growth of the day's total as the database counts it (`97cb84b`).

## 2026-12-10 · Evaluation gates could pass on questions that were never measured

- **What was wrong.** The latency gate timed only answered questions, so a run in which some questions hit the 45-second deadline could still show PASS. The first-event gate ignored questions that never opened a stream, and the citation check did not test that each citation number on a shown sentence exists in the answer's citation list.
- **How it was caught.** A separate agent's review of the runner; the scorer's own file says that errors never pass a gate.
- **Fix.** `eval/lib/score.ts` marks those gates INCOMPLETE when a question errored or was not measured and counts a citation number missing from the list as a violation, each with a unit test (`97cb84b`).

## 2026-12-10 · Assumed a file-upload deployment builds like a Git deployment

- **What was wrong.** The AI assumed that a Vercel deployment made by uploading files builds like a Git deployment. It wrote a deploy helper that uploaded the repository's files through Vercel's REST API with the install command `cd ../.. && npm ci`; an upload deployment builds in an isolated copy of the project's root directory, so `../..` is not the repository root.
- **How it was caught.** The trial build failed with "can only install with an existing package-lock.json", and two probe builds that printed the working directory showed where the build runs.
- **Fix.** Deploy from Git only: a Git deployment builds inside the checkout, where the command works. The upload helper is kept for diagnosis only and is not in the repository.

## 2026-12-10 · Assumed Vercel's Express preset would build the API's TypeScript entry

- **What was wrong.** The decision record assumed that Vercel's Express preset would build the API's TypeScript entry, and the skeleton deploy that would have tested this was skipped. The preset forces a type check of its own and resolves every import in CommonJS mode, so a package that ships both formats gets its CommonJS typings even in an ESM project.
- **How it was caught.** The first Git trial build on Vercel failed with "NODE_TYPESCRIPT_ERROR src/app.ts(31,5): error TS2349: This expression is not callable" on the default import of `helmet`, although the local typecheck passed. Reading the builder's source in a Linux container showed the cause.
- **Fix.** The API is compiled with `tsc` (`npm run build:api`), and `"outputDirectory": "dist"` makes the preset use `dist/index.js`. Function settings go under the key `index.js` and included files under `dist/index.js`, each confirmed by building with Vercel's builder in the container and reading the output config (`823192d`).

## 2026-12-10 · PDF character maps were shipped but could not be found

- **What was wrong.** pdf.js's character maps were shipped in the function but could not be found. The code locates the `cmaps` folder by resolving `pdfjs-dist/package.json`; the first bundle did not contain that file, the lookup threw inside a `try`/`catch`, and the maps were silently unused.
- **How it was caught.** The AI's smoke test of the built function reported the `package.json` as missing.
- **Fix.** `includeFiles` in `apps/api/vercel.json` also lists `pdfjs-dist/package.json` (`823192d`).

## 2026-12-10 · Planned the production deploy without checking the account's allowance

- **What was wrong.** The AI planned the production deploy on a Vercel account without checking its remaining allowance. Both projects had been created on the author's free Hobby team, which had already used 3.88 of its 4 Active CPU hours in the rolling 30 days on the author's other apps; reaching the limit pauses every project in the team.
- **How it was caught.** The author asked whether the compute would fit in what the account had left, and `vercel billing usage` gave the figure.
- **Fix.** The Git link was removed within minutes so that nothing could deploy there, and the author moved both projects to a 14-day Pro trial team. Nothing of SourceLens ever served traffic from the Hobby team. No repository change.

## 2026-12-10 · Deployed the web app from a commit that lacked the script it calls

- **What was wrong.** The AI committed and pushed the web app and started a production deployment while the root `package.json`, which defines the `build:web` script the deployment calls, was still uncommitted; it was being held back for the API commits.
- **How it was caught.** The deployment log: the build failed after 26 seconds with `npm error Missing script: "build:web"`.
- **Fix.** The root scripts were committed (`0df1dfe`) and the deployment was run again; the site went live on that deployment.

## 2026-12-10 · An evaluation dry run would have shared the job queue with other agents

- **What was wrong.** The first evaluation plan started a second local API process for a mock dry run. The local job queue is global, so that process's job runner would have claimed jobs created by the integration tests that other agents were running at the same time.
- **How it was caught.** The AI reviewed the plan before relaunching it after an interruption.
- **Fix.** The evaluation runner was reviewed statically instead, and its first real run was against the deployed API.

## 2026-12-10 · Answerable questions were refused when the question named a year

- **What was wrong.** The numeric check drops a sentence when any number in it is missing from the text it cites, but the writer's instructions never said so. For "What final dividend per share is the Board recommending for 2026?" the writer wrote the right sentence with "for 2026" appended, the check removed it, and the user got "I could not find this in your documents". The AI's first fix, a one-line rule (`fca8e6b`), was assumed to work and did not.
- **How it was caught.** The first evaluation run against production refused 2 of 3 prose questions, and asking the same questions without the year confirmed the cause. Re-asking on production after the first fix showed the same refusals; printing the writer's sentence and the check's verdict in a local debug build showed that the model still appended the year.
- **Fix.** An explicit rule with a worked example (`66275af`); both questions are then answered with a page-2 citation. Still open: a question that presupposes a subject the cited sentence does not state ("the Board" where the text says "We") is rejected by the judge and ends in "not found".

## 2026-12-10 · A retry was built before measuring whether it helps

- **What was wrong.** After the evaluation showed answers being refused when the writer added a detail its cited text does not state, the AI built a repair round: when the checks remove every sentence, the writer gets the same passages again with a fixed correction note. It wrote the code and four unit tests on the belief that this would rescue those questions.
- **How it was caught.** Before committing, the AI tried it with real providers on three refused questions. One was answered on the first attempt without needing the retry; the other two were refused again, after 18 and 23 seconds instead of about 10.
- **Fix.** The change was not committed. The README states the weakness and that the retry did not help. The evaluated code and the deployed code stayed the same.

## 2026-12-10 · Reverting files rewrote them with Windows line endings

- **What was wrong.** The AI discarded that prototype with `git checkout`. With `core.autocrlf` on, Git wrote the files back with CRLF line endings, and the next `npm run check` failed in the lint step on seven files whose committed content was correct.
- **How it was caught.** `npm run check` failed, and the formatter's output showed a carriage return at the end of each line.
- **Fix.** `.gitattributes` now sets `* text=auto eol=lf`, so every checkout uses LF (`754b9b4`).

## 2026-12-10 · The keep-alive workflow was not valid YAML

- **What was wrong.** The decision record's copy of `.github/workflows/keepalive.yml` had its `run:` line as a plain YAML scalar containing `Authorization: Bearer`, and a colon followed by a space is not allowed inside one. A build agent copied it exactly. GitHub rejected the file, recorded a failed run on every push and would never have run it on schedule, so the free database would have been paused after a week without traffic.
- **How it was caught.** The AI triggered the workflow by hand to test its secrets. GitHub answered 422, "Workflow does not have 'workflow_dispatch' trigger", and the run list showed five failed push runs named after the file path instead of the workflow.
- **Fix.** The run line is now a block scalar and the decision record's copy is corrected (`733c0d6`). A manual run then succeeded, which also showed that the cron secret and the tick route work in production.

## 2026-12-10 · The ignored-build-step command failed the deployment it was meant to allow

- **What was wrong.** The decision record said that if the previous deployment's commit was missing from Vercel's shallow clone, `git diff` would exit 128 and Vercel would build. Vercel builds only on exit 1; any other code fails the deployment.
- **How it was caught.** A web deployment stopped after 7 seconds at the ignore step with "fatal: bad object", once more than ten commits had been pushed since the previous web deployment.
- **Fix.** The command ends in `|| exit 1` in both `vercel.json` files, and the decision record states the rule (`ee8bfbe`).

## 2026-12-10 · The check against hidden direction marks contained them

- **What was wrong.** The regular expression in `apps/api/src/evidence/layer1.ts` that rejects bidirectional control characters in an answer was written with the invisible characters themselves, as was one test string in `apps/api/src/ingest/normalize.test.ts`. The code worked, but the file that defends against hidden bidirectional text carried it, and GitHub flags such files. An earlier build agent had made the same slip in two other files and fixed it there.
- **How it was caught.** The agent that verified this log read the fix agent's edits and flagged the literal characters.
- **Fix.** They are now `\uXXXX` escapes; the pattern is unchanged and the unit tests pass (`d265dc4`).

## 2026-12-10 · The README gave the wrong severity counts for the review

- **What was wrong.** The AI told the README's writer that the adversarial review found 2 high, 6 medium and 12 low issues. It had counted from the three reports' summaries without adding them up correctly. The reports hold 2 high, 7 medium and 11 low.
- **How it was caught.** The agent that compiled this log counted the findings in the journals and reported the difference.
- **Fix.** The README is corrected in the commit that adds these entries.

## 2026-12-10 · A scripted edit turned three files to Windows line endings

- **What was wrong.** While integrating the `ui-v2` work, the AI moved three web modules (`lib/api/imports.ts`, `folders.ts`, `tools.ts`) onto the shared `API_ROUTES` table with a small Python script. Python's text mode on Windows writes `\r\n`, so all three files were rewritten with CRLF line endings.
- **How it was caught.** `biome check .` reported a formatting error on every line of the three files.
- **Fix.** `biome check --write` on those files restored LF; later scripted edits pass `newline="\n"`. The files were committed with LF endings in `ceb2963`, `665997c` and `5e8673e`.

## 2026-12-10 · A tool draft was thrown away for one over-cited sentence

- **What was wrong.** The document tools' parse allowed at most three citations per sentence, the same limit Layer 1 enforces, so a draft in which one sentence cited four units failed as a whole. With real providers, `openai/gpt-6-luna` did this on 2 of 15 summary sentences: the draft was rejected, the fallback writer ran, and the run took 35.8 seconds.
- **How it was caught.** A run of the five tools with real providers on the local stack, with a diagnostic script that recorded each attempt's outcome.
- **Fix.** The parse accepts up to 12 citations; Layer 1 still drops any sentence that cites more than three units, so only that sentence goes. A test covers both (`f92c13e`).

## 2026-12-10 · Output caps sized for answers were too small for the tools

- **What was wrong.** When the tools were added, the model slots kept output caps sized for answers of at most ten sentences, although a tool drafts 16 to 18 sentences with quotes and sends them to the judge in one batch. The default judge was cut off at 2,000 tokens on a 15-sentence summary batch (billed, and the fallback judge ran); later batches needed 2,038 and 2,704. The OpenRouter free writer was cut off at 2,500 on a summary draft, and the Groq judge used all of its 1,200. The mocked runs could not show this.
- **How it was caught.** The same real-provider run, from the token counts and outcomes in the usage rows.
- **Fix.** Default judge 3,000 (the brief judge stays at 2,000), OpenRouter free writer 4,000, both Groq judges 2,000 (`7d54b95`); the decision record's cap table is updated (`b88845e`).

## 2026-12-10 · Two test inputs the QA agent got wrong

- **What was wrong.** To test the YouTube import, the agent typed a video ID from memory (`V74AxCyOTvg`) for a talk it named; no such video exists. To test Word imports, it built a .docx with PowerShell's `Compress-Archive`, which writes backslashes into zip entry names, so the file was not a valid Word document.
- **How it was caught.** The import's oEmbed check refused the video ID with a 400, and the app refused the file with "This Word file could not be read".
- **Fix.** Video IDs are checked with oEmbed before use, and the test .docx was rebuilt with jszip, after which the upload worked. No app change.

## 2026-12-10 · Three slips in the tool panel's focus handling

- **What was wrong.** Moving the tool options into a popover once a result is shown removed the Stop button's container, so keyboard focus fell to the page when a run ended. The listener added to fix that called `document.addEventListener`, but `ToolPanel` has a `document` prop (the open document) that hides the global, so the panel crashed. The new one-row tool tabs scrolled inside a box with no padding, which clipped the 2 px focus ring.
- **How it was caught.** Sampling the focused element in Playwright after Generate and Regenerate; the same script finding the Generate button missing, and the type checker (TS2339); a screenshot from the keyboard pass.
- **Fix.** Focus moves to the result's first action or the tool heading, the listener uses `window.document`, and the tab list has 4 px of padding (`dece641`).

## 2026-12-10 · A scratch script copied outside the agent's own paths

- **What was wrong.** While fixing a module-resolution error in a test script, the UI agent copied the script into `.ops/`, a folder it did not own and that other agents and the lead use.
- **How it was caught.** The agent noticed at once and reported it.
- **Fix.** Deleted in its next command; scratch scripts stay in the session's scratch folder.

## 2026-12-10 · README drafts stated three things the code does not do

- **What was wrong.** The README agent's draft said the evaluated answer path was unchanged by the redesign, listed `packages/shared` among the unit-tested folders, and said the import routes answer 404 for an ID the caller does not own. The answer path was refactored in `d2140c3`, `packages/shared` has no test files, and the import routes take no ID.
- **How it was caught.** The agent's own checks before handing over: `git diff --stat 66275af HEAD` on the answer, evidence and model folders, a listing of `packages/shared/src/*.test.ts`, and a read of the import integration tests.
- **Fix.** All three sentences were corrected before the README was committed (`627befa`).

## 2026-12-10 · The README capture script miscounted allowances and cut off the receipt

- **What was wrong.** The screenshot script's header said one question and two tool runs use four of a guest's question allowances; they use three, exactly a guest's paid allowance. As handed over, it would also have written 2880 × 1800 images, and its 900 px receipt shot cut off the list of companies that received excerpts, which the README's caption promises.
- **How it was caught.** The README agent re-read the comment against `PLAN_LIMITS`; the final agent looked at the first run's receipt image.
- **Fix.** The comment is corrected, with a warning about retried steps; the script takes 1x images and a taller window for the receipt. The committed images are from the second run (`627befa`).

## 2026-12-10 · A QA script reported a citation highlighted on the wrong page

- **What was wrong.** The real-provider QA agent reported that an answer's inline citation highlighted page 1 instead of page 2. Its script had clicked the first match for `[aria-label^="Source 1:"]`, which was the Document Brief's citation, not the answer's.
- **How it was caught.** The final agent read the screenshot: it showed "Back to brief", which appears only after a jump from the brief.
- **Fix.** No app change. Citation clicks in the scripts are scoped to the conversation, and the answer's citation opened page 2 with clause 5.2 highlighted in both capture runs.

## 2026-12-10 · Tool results said every removed statement lacked support

- **What was wrong.** A tool result said statements were removed "because the cited text did not support them", twice: in a notice and in the footer. The removed count also includes statements cut by the per-tool length caps and by the quote and number checks.
- **How it was caught.** The real-provider QA agent compared the count with the run's steps.
- **Fix.** The footer says "N statements removed by the checks." and the notice is not repeated for tools; answers keep their wording (`dece641`).

## 2026-12-10 · "3.6 s" broke across two lines under an answer

- **What was wrong.** The record line under an answer joined the number and its unit with an ordinary space, so a wrapped line left the "s" on its own.
- **How it was caught.** Looking at the first answer screenshot for the README.
- **Fix.** A no-break space, written as an escape, with four tests (`62523e7`).

## 2026-12-10 · End-to-end script steps that ran before the page was ready

- **What was wrong.** The final agent's end-to-end script set the library's file input before the page had hydrated, so the .docx was silently ignored. At 390 px it checked once, too early, for the mobile "Chat and tools" switch, then timed out on the Flashcards tab.
- **How it was caught.** Each width failed one of eight checks, and the failure screenshots showed why.
- **Fix.** The script uses the file chooser after load and waits for the switch; both widths then passed 8 of 8. No app change.

## 2026-12-10 · The decision record kept the old consent text and caps

- **What was wrong.** After the code changed the Gemini consent text and version and three output caps, `docs/DECISIONS.md` still quoted the old ones.
- **How it was caught.** The QA agent's hand-off note listed the sections.
- **Fix.** Sections 2.6, 3.2, 3.7 and the 9.3 limits row are updated (`b88845e`).

## 2026-12-10 · Every test file failed because of a lowercase drive letter

- **What was wrong.** The AI ran `npm run check` after changing into the repository as `/c/Users/...`, which gave Node the working directory `c:\Users\...`. All 73 test files then failed at their first `describe` with "Cannot read properties of undefined (reading 'config')".
- **How it was caught.** Every file failed at once, while the previous agent had run the same tree green; `process.cwd()` showed the lowercase drive letter.
- **Fix.** Checks run from `C:/Users/...`, where all 1,128 tests passed. No code change. Why Vitest fails with the lowercase spelling was not investigated.

## 2026-12-10 · The first retry schedule for YouTube imports was too short

- **What was wrong.** To rescue YouTube imports from Gemini's "high demand" errors, the AI first wrote three attempts with pauses of 3 and 6 seconds, on the belief that the overload lasts only a moment.
- **How it was caught.** A check of the import's transcription step with the real provider, before committing: all three attempts got a 503 within 17 seconds, while a single call a minute later succeeded. The overload comes in bursts.
- **Fix.** Four attempts with pauses of 3, 8 and 15 seconds, while at least 45 seconds remain before the deadline. The next real check got a 503 on the first attempt and a transcript on the second (`ed1205d`).

## 2026-12-10 · Popups scaled their text, and dialogs sat on half pixels

- **What was wrong.** The popup components the AI built animated with zoom keyframes (0.98 to 1), switched their overflow to hidden while closing, kept `transition: all` (a duration utility with no property named), and centred dialogs with a −50% translate. The text inside a menu moved by up to 7.4 px while it opened or closed, an inner scrollbar vanished mid-fade and widened the items by 15 px, and dialogs of odd height drew blurred text.
- **How it was caught.** The owner saw it: "the text inside them is a bit unaligned when we open and close". An agent then logged every popup's text position on every animation frame.
- **Fix.** Popups only fade, as an opacity transition between Base UI's starting and ending styles; dialogs are centred by layout. Text travel afterwards: 0.00 px on every popup (`377ac2a`).

## 2026-12-10 · The docked sidebar had no transition at all

- **What was wrong.** The AI built the sidebar's open and close as a display switch, so it appeared and vanished in one frame and the page jumped.
- **How it was caught.** The owner: "the sidebar is not closing smoothly".
- **Fix.** One layout change, then a 200 ms slide on a transform; hidden, the sidebar is inert (`c9616ef`).

## 2026-12-11 · A claimed performance gain was machine load

- **What was wrong.** The agent finishing the sidebar work first recorded that the change cut long animation frames in the workspace from 7 to 3, by comparing its run with an earlier agent's.
- **How it was caught.** Its own same-session comparison against an emulation of the old behaviour: 6 and 6. The earlier difference came from four agents sharing the machine.
- **Fix.** The notes, the commit message and `docs/DESIGN.md` claim only the slide; the long-frame count is stated as unchanged (`c9616ef`).

## 2026-12-11 · Stop also submitted the form

- **What was wrong.** In the chat box and in a tool's options card, the Stop button turned back into a submit button during its own click, so stopping also submitted: an error appeared, a drafted question would have been asked, and a tool started a new run. After a stopped first question, the next one answered "Not found", because the address kept a conversation id the server had never saved.
- **How it was caught.** The interface audit's keyboard and mouse scripts, then the fixing agent's request counts.
- **Fix.** Stop cancels its own click, and a conversation that was never saved is started again instead of asked with its id (`312cd89`).

## 2026-12-11 · A citation tapped on a phone stayed on page 1

- **What was wrong.** Below 1024 px the reader is hidden while the chat shows. The citation jump waited two frames and gave up, so the document opened on page 1 with no highlight. The product's central promise did not work on phones and tablets, and the earlier phone checks had looked only at layout.
- **How it was caught.** An agent researching reference sites tried the flow at 390 and 768 px.
- **Fix.** The jump waits until the reader is visible and measured, then asks again until nothing moves (`312cd89`). The lead's smoke test now taps a citation at 390 px.

## 2026-12-11 · Every first question logged a 404

- **What was wrong.** Since the first version, the workspace asked the server for a new conversation as soon as its id appeared, before the first answer had saved it. The server answered 404 on every first question; nothing broke, so nobody saw it.
- **How it was caught.** The lead's combined smoke test failed its "no console errors" check, and a request log showed the order.
- **Fix.** The query waits while the question that starts the conversation is running (`312cd89`).

## 2026-12-11 · A refused file hid the progress of everything after it

- **What was wrong.** On the home, the line "One file was not added…" outranked the progress line and was cleared only by the next drop. After one refused file, a pasted link or the accepted files of the same drop showed no progress at all.
- **How it was caught.** The interface audit dropped a .zip and then pasted a link.
- **Fix.** Progress and the refusal show side by side, and any new action clears the refusal (`01122a0`).

## 2026-12-11 · The consent text pointed to a Settings page that does not exist

- **What was wrong.** The free-provider notice ended "You can turn these off at any time in Settings." There is no Settings page; the switches are on the Account page.
- **How it was caught.** The interface audit of the consent dialog.
- **Fix.** The sentence names the Account page. Because the text changed, the consent versions moved to `.r2`, so earlier consents are asked again (`eaef1ab`).

## 2026-12-11 · The app described things that were not built or not enforced

- **What was wrong.** "How it works" said the Select step adds neighbouring passages and keeps table headers; it does neither. Sign-in and Privacy said guest sign-in "is protected by" Cloudflare Turnstile, while the server-side setting that enforces it was still off. Privacy gave Vercel's log retention as 1 hour, the figure of a plan the projects had left. The API refused a brief for a sample with "Sample documents come with their brief."; they come without one.
- **How it was caught.** A documentation audit that checked each claim against the code and the deployment notes.
- **Fix.** Each sentence now says what is true (`a053951`, `63e6419`); the README and `docs/ARCHITECTURE.md` state that the bot check is not enforced on the server yet (`ce32cdc`).

## 2026-12-11 · The planning documents promised checks that were never built

- **What was wrong.** The decision record describes a quality breaker; it exists as a tested function that nothing calls. The build guide promises a start-up check that refuses tracing variables; it was never written. The guide also says the README's diagram is generated from the graph; it is drawn by hand.
- **How it was caught.** The same documentation audit.
- **Fix.** Dated "as built" notes in both documents, and `docs/ARCHITECTURE.md` says tracing is off by configuration only (`ce32cdc`). The two checks are still not built.

## 2026-12-10 · Interface rules the project's own design contract already stated

- **What was wrong.** Keyboard focus could land on a button hidden under the sticky top bar; the menu row under the mouse was 1.05:1 against the menu; delete confirmations had the same colour as the dimmed page; link-style buttons were 22 px tall on touch screens; "Today" and "Yesterday" in the sidebar used UTC days; the top bar was 57 px in a layout that assumes 56, which gave the workspace a 1 px page scroll.
- **How it was caught.** An audit against Vercel's Web Interface Guidelines that measured each one in a browser.
- **Fix.** `377ac2a`, `c9616ef`, `0666a77` and `65eed92`.

## 2026-12-11 · Fixes that broke something else, caught before commit

- **What was wrong.** Replacing the popup keyframes removed the New folder dialog's opening fade, because it was remounted with a key and a dialog that mounts open skips its transition. Buttons made focusable while off stopped answering their arrow keys, because a disabled Base UI button does not call its own key handler. Focus was sent back to "Present" before the browser had left full screen, and landed on the page. A wider resize handle took drags meant for the reader's scrollbar. A script wrote a raw no-break space into `format.ts` instead of its escape. A reworded privacy sentence claimed more than the page had said. The lead put a JSX comment before a component's root element.
- **How it was caught.** The agents' own after-measurements and scripts, a byte dump, and re-reading before moving on.
- **Fix.** Each was corrected or reverted in the same pass; none reached a commit.

## 2026-12-11 · Measurement scripts that misreported the product

- **What was wrong.** A frame recorder passed a Playwright-only selector to `document.querySelector`, which threw, so two menus logged no frames in two runs. A popover scenario ran on Summary, which has no Options button, and timed out every time. A scroll jump caused by Playwright's own click was first taken for an app defect. Escape pressed from the resize handle was read as "Escape does not close the brief". An audit said no test pins the duration format; one does.
- **How it was caught.** Reading the logs against the code, a raw mouse click in place of the library call, and a search of the tests.
- **Fix.** The scripts were corrected and re-run before anything was reported; the duration format was left alone.

## 2026-12-10 · Two eight-agent runs were cut off by the usage limit

- **What was wrong.** The lead launched eight heavy agents in parallel, twice. Each run hit the five-hour usage limit after about half an hour with most agents unfinished, and the second launch repeated the first's mistake on a fresh allowance. About ten hours passed before the work was done, and twenty leftover servers had to be stopped by hand.
- **How it was caught.** The workflow reported six of eight, then seven of eight, agents failed on the limit.
- **Fix.** From the second run on, every agent wrote one-line progress notes as it worked, which let a third run of four lean agents with fixed lists finish from what was left.

## 2026-12-11 · Two slips in the documentation pass

- **What was wrong.** The agent writing the docs edited `CLAUDE.md` because its task said to, although only the owner or the lead may change the project's instruction file. The lead's brief dated the first complete YouTube import to 11 December; the run's log says 23:58 on 10 December.
- **How it was caught.** The agent re-read its rules and reverted its edit; it also checked the date against the log.
- **Fix.** The lead made the two factual `CLAUDE.md` edits itself and told the owner; the docs say 10 December (`ce32cdc`).
