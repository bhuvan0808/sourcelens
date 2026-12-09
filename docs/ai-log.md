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
