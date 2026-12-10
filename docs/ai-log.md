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
