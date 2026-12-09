# SourceLens — Design contract

This file is the single source of truth for how SourceLens looks, moves and speaks. Coding agents read it before any interface work. If a screen needs something this file does not cover, extend the file first, then build.

Place it at `docs/DESIGN.md` in the repository.

---

## 1. Direction

**A reading room, not a dashboard.**

The user came to read a document and check an answer against it. The interface behaves like a well-set page: ink on warm paper, margins, hairline rules, footnotes. The document is the largest thing on screen. The conversation is an index into it.

Six words to design by: *paper, ink, rule, margin, footnote, highlighter.*

Three rules of colour:

1. **If it is indigo, you can act on it.** Links, buttons, focus, selection. Nothing decorative is indigo.
2. **Coral is a highlighter pen.** It appears only on evidence: the cited lines on a page, the mark under a cited sentence, the stroke in the landing proof. It is never a button, a badge or text.
3. **Everything else is ink and paper.**

**One standout moment per page.** Landing: the live proof (section 7.3). Workspace: the citation jump (section 7.2). Every other element stays still unless it is explaining a change of state.

---

## 2. Colour

Brand anchors are ViralLens's published CSS custom properties, read from the site's stylesheet. Neutrals are derived by mixing ink into paper. All contrast figures are measured (WCAG 2.x), not estimated.

### 2.1 Tokens

```css
:root {
  color-scheme: light;

  /* Brand anchors (ViralLens) */
  --paper: #FFF9EE;         /* cream: page background */
  --ink: #191919;           /* text */
  --indigo: #3201C6;        /* action */
  --violet: #7C2AE8;        /* rare accent */
  --coral: #FB6443;         /* evidence */
  --midnight: #090331;      /* inverse band */

  /* Derived */
  --surface: #FFFFFF;       /* PDF page, inputs, popovers */
  --canvas: #F1ECE1;        /* ink 6% in paper: the well behind the PDF */
  --rule: #E3DED4;          /* ink 12%: hairlines */
  --rule-strong: #8C8984;   /* ink 50%: borders that carry meaning */
  --ink-muted: #5E5C59;     /* ink 70%: secondary text */
  --ink-subtle: #75736E;    /* ink 60%: placeholders, on paper or white only */
  --indigo-hover: #2B01A8;
  --indigo-wash: #EFE5EB;   /* indigo 8% in paper: selected row, active citation */
  --coral-ink: #B0462F;     /* coral darkened 30%: the only coral that may be text */
  --coral-wash: #FFE7D9;
  --mark: rgb(251 100 67 / 0.35);   /* highlighter; mix-blend-mode: multiply */

  /* Status (always with an icon and words) */
  --verified: #17663F;
  --caution: #8A5A00;
  --danger: #B3261E;

  /* shadcn mapping */
  --background: var(--paper);          --foreground: var(--ink);
  --card: var(--surface);              --card-foreground: var(--ink);
  --popover: var(--surface);           --popover-foreground: var(--ink);
  --primary: var(--indigo);            --primary-foreground: #FFFFFF;
  --secondary: var(--canvas);          --secondary-foreground: var(--ink);
  --muted: var(--canvas);              --muted-foreground: var(--ink-muted);
  --accent: var(--indigo-wash);        --accent-foreground: var(--ink);
  --destructive: var(--danger);
  --border: var(--rule);               --input: var(--rule-strong);
  --ring: var(--indigo);
  --radius: 0rem;
}
```

Components use tokens only. No hex values outside this block.

### 2.2 Measured contrast

| Pair | Ratio | Verdict |
|---|---|---|
| Ink on paper / on white / on canvas | 16.8 / 17.6 / 14.9 | AAA |
| Muted ink on paper / on white / on canvas | 6.4 / 6.7 / 5.7 | AA |
| Subtle ink on paper / on white / on canvas | 4.5 / 4.7 / 4.0 | AA on paper and white only; never on canvas |
| Indigo on paper / on white / on canvas | 10.3 / 10.7 / 9.1 | AAA |
| White on indigo / on indigo-hover | 10.7 / 12.6 | AAA |
| Ink on indigo-wash; indigo on indigo-wash | 14.3; 8.7 | AAA |
| Violet on paper | 6.0 | AA |
| **Coral on paper / on white** | **2.9 / 3.0** | **Fails as text. Evidence fill and thick rules only.** |
| Coral-ink on paper | 5.3 | AA |
| Black text under the highlighter (`#FEC9BD` on a white page) | 14.3 | AAA |
| Highlighter against the white page | 1.5 | Not enough alone: always add the 2 px indigo rule |
| Rule-strong on paper / on white | 3.3 / 3.5 | Passes 3:1 for boundaries |
| Hairline rule on paper | 1.3 | Decorative only; never the sole boundary of a control |
| Verified / caution / danger on paper | 6.7 / 5.7 / 6.2 | AA |
| Paper on midnight; coral on midnight | 18.7; 6.6 | AAA; AA |

### 2.3 What was not used, and why

- **ViralLens brand blue `#0000FF`.** Passes contrast (8.2:1) but vibrates against cream. Indigo does the same job calmly.
- **The Color Thief values from V2** (`#3507C3`, `#7D2ED6`, `#E56A6B`, `#0E081E`). They are approximations sampled from a screenshot; the real tokens are in section 2.1.
- **ViralLens's radii (12, 16 and 60 px) and its Be Vietnam and Inter type.** SourceLens borrows the colours, not the marketing site's shape language. This is a reading product.

---

## 3. Typography

| Family | Role | Source |
|---|---|---|
| **Newsreader** (variable, with optical sizes) | Everything you read: headlines, answers, quotes, the brief | `next/font/google`, with the `opsz` axis |
| **Geist** | Everything you operate: buttons, lists, labels, forms | `next/font/google` |
| **Geist Mono** | Metadata: page numbers, versions, counts, citation numerals, receipts | `next/font/google` |

| Token | Family | Size / line height | Weight | Tracking | Used for |
|---|---|---|---|---|---|
| `display-xl` | Newsreader | clamp(44px, 6vw, 76px) / 1.02 | 400 | -0.02em | Landing headline |
| `display` | Newsreader | 40 / 1.1 | 400 | -0.015em | Page titles |
| `title` | Newsreader | 26 / 1.2 | 500 | -0.01em | Section headings, document title, dialog titles |
| `reading` | Newsreader | 18 / 1.6 (17 / 1.55 under 768 px) | 400 | 0 | Answers, the brief, long-form pages |
| `quote` | Newsreader italic | 20 / 1.45 | 400 | 0 | Pull quotes, quoted source text |
| `ui` | Geist | 14 / 20 | 400, 500 | 0 | Controls and lists |
| `ui-sm` | Geist | 13 / 18 | 400, 500 | 0 | Secondary interface text |
| `label` | Geist Mono, uppercase | 11 / 16 | 500 | 0.08em | Eyebrows, section numbers, table headers |
| `meta` | Geist Mono | 12 / 16 | 400 | 0 | Pages, versions, counts, timings |
| `cite` | Geist Mono, superscript | 11 | 500 | 0 | Citation numerals |

Rules:

- Reading text is 60 to 68 characters wide. Never full width.
- `text-wrap: balance` on headings, `text-wrap: pretty` on reading text.
- `font-variant-numeric: tabular-nums` wherever numbers change or align.
- Curly quotes and real apostrophes. Sentence case everywhere except `label`.
- Inputs are at least 16 px on touch devices so the browser does not zoom.
- Two weights per family at most.
- Long-form and answer text is styled with shadcn typeset: one `typeset-answer` preset (serif body, 18 px, leading 1.6, flow 1em) and one `typeset-page` preset for marketing and legal pages.

---

## 4. Layout

- **Grid.** 4 px base. Spacing steps: 4, 8, 12, 16, 24, 32, 48, 64, 96.
- **Corners.** Square. The only round things are status dots and avatars.
- **Rules, not boxes.** Sections are separated by a hairline and a mono section number ("01"), not wrapped in cards.
- **Asymmetry.** Marketing sections use 7 / 5 or 8 / 4 splits on a 12-column grid, 1200 px maximum, with outer margins of `clamp(20px, 5vw, 80px)`. No centred stacks of three equal cards.

**Workspace**

```
+------------------------------------------------------------------+
| SourceLens   Supplier Agreement  v2  214 pp      scope   account |  48
+----------+-----------------------------------+-------------------+
| DOCUMENTS|                                   | YOU ASKED         |
| Supplier |      +-----------------------+    | What is the       |
|  v2 214pp|      |                       |    | notice period?    |
| Policy   |      |   PDF page (white)    |    |                   |
|  v1  38pp|      |   on canvas well      |    | Either party may  |
|          |      |  |####### cited ###|  |    | end the agreement |
|          |      |                       |    | with 60 days'     |
| + Upload |      +-----------------------+    | written notice.¹  |
|          |                p. 14 / 214        | SOURCES           |
|          |                                   | 1  p. 14  "…"     |
|          |                                   | ----------------- |
|          |                                   | Ask a question    |
+----------+-----------------------------------+-------------------+
   248               56%                              44%
```

- Top bar 48 px. Document rail 248 px, collapsing to 56 px. Reader and conversation split 56 / 44 and resizable, with minimum widths of 420 and 360 px.
- The reader sits on `--canvas`; pages are `--surface`.
- The conversation column holds the reading measure with 24 px padding.

---

## 5. Components

**Buttons.** Square, 36 px high (44 px on touch), Geist 14 / 500. Primary: indigo fill, white text. Secondary: 1 px `--rule-strong` border on paper. Tertiary: text with a 1 px underline offset 3 px; the underline thickens on hover. One primary button per view.

**Inputs.** White, 1 px `--rule-strong` border, 40 px high, label above in `ui-sm` 500. Errors appear below with an icon and a sentence that says what to do.

**Composer.** A writing line, not a chat box: white surface, hairline above, growing textarea, an "Ask" button. A hint row in `meta`: `Enter to ask · Shift+Enter for a new line · Asking: this document`.

**Answer.** No bubbles, no avatars.

1. `label`: YOU ASKED. Then the question in `ui` 500.
2. The answer in `reading`.
3. `label`: SOURCES. A numbered list with hanging mono numerals. Each item: `meta` line (title · v2 · p. 14) and the quoted text in `quote`, three lines then "more".
4. The record line in `meta`, muted: a check icon and `5 statements checked against 4 passages · 0 removed · 8.2 s`. It opens the step trace.

**Citation numeral.** A `<button>` rendered as a superscript indigo numeral in `cite`. Hit area at least 24 by 24 px. Label: "Source 2: Supplier Agreement, page 14".

- Hover or focus: indigo-wash behind the numeral, a 2 px coral mark under the sentence it supports, and a preview highlight in the reader.
- Click or Enter: the reader jumps and the highlight is pinned.
- `[` and `]` move between citations. `Esc` clears the pin.

**Highlight on the page.** `--mark` with `mix-blend-mode: multiply` over the cited lines, plus a 2 px indigo rule down the left edge of the block and a small indigo flag carrying the citation number. The rule and flag are what make it visible to someone who cannot see the tint.

**Not found.** A block with a 2 px caution rule on the left. Title in `ui` 600: "Not found in your documents". Then `label`: CLOSEST PASSAGES, NOT AN ANSWER, and up to three passages.

**Statements removed.** One line with a caution icon: "2 statements were removed because the cited text did not support them."

**Progress trace.** A vertical list on a 1 px rule. Each step: status glyph, label in `ui-sm`, count in `meta` (animated with NumberFlow). The active step's label shimmers. The list is an `aria-live="polite"` region.

**Document row.** Title in `ui` 500, truncated in the middle so the file extension and version stay visible. Below, in `meta`: `v2 · 214 pp · 2 pages not read`. Status is words plus an icon. Selected: indigo-wash and a 2 px indigo rule on the left. Overflow menu: View brief, Replace with a new version, Delete permanently.

**Version chip.** `meta`, 1 px `--rule-strong` border: `v2`. Stale: caution text, `v1 · replaced`.

**Dialogs.** Square, paper, 1 px `--rule-strong`, title in `title`. A destructive dialog lists exactly what will be removed, with counts. Focus starts on Cancel.

**Toasts (Sonner).** White surface, 1 px rule, square. One at a time. Confirmations and undo only; anything the user must act on is inline.

**Tables in answers.** Mono uppercase headers, hairline row rules, tabular numerals, no stripes. Wide tables scroll inside their own container.

**Receipt.** Geist Mono throughout, dashed rules, counts right-aligned, like a till slip.

**Empty states.** A `label`, one serif sentence, one action. No illustrations of robots or sparkles.

---

## 6. Depth

Nearly flat.

- Rules do the work shadows usually do.
- Two things cast a shadow: a PDF page on the canvas (`0 1px 0 var(--rule), 0 8px 24px -12px rgb(25 25 25 / 0.18)`) and floating layers (popovers, dialogs).
- No blur, no glass, no gradients, no glow.

---

## 7. Motion

### 7.1 Rules

- Motion explains a change of state. It never decorates.
- Animate `opacity`, `transform` and `clip-path` only. Never `transition: all`.
- Durations: 120 ms for hover and press, 180 ms for small entrances and exits, 300 ms for the highlight sweep. Easing: `cubic-bezier(0.22, 1, 0.36, 1)`.
- Animations are interruptible. Nothing blocks input.
- No loops, except the shimmer on the active progress step, which stops when the tab is hidden.
- The app is wrapped in `<MotionConfig reducedMotion="user">`, and CSS has a `prefers-reduced-motion` block. With reduced motion, highlights appear instantly and the landing proof renders in its finished state.

### 7.2 Workspace moment: the citation jump

On click: the reader scrolls so the cited block is centred; the mark sweeps left to right across each cited line with a `clip-path` reveal (300 ms, 40 ms stagger per line); the indigo rule and flag fade in (180 ms).

### 7.3 Landing moment: the live proof

Two specimens side by side, built in the DOM with real text: a typeset answer on the left, a document page on the right.

1. 400 ms after first paint, numeral ¹ takes an indigo wash.
2. A thin indigo connector draws from the numeral to the cited line (SVG path, 500 ms).
3. A coral marker stroke with a slightly irregular hand-drawn edge sweeps across that line (600 ms).
4. The same for ² and ³, 900 ms apart. Then it stops.
5. After that it is interactive: hovering or focusing a numeral redraws its link.

Built with Motion and SVG. No canvas, no WebGL, no video. The headline is text, so the largest paint is not waiting on the animation.

---

## 8. Responsive behaviour

| Width | Behaviour |
|---|---|
| Under 768 px | Two tabs: Reader and Answers. Documents in a bottom drawer. Tapping a citation switches to the Reader and shows a "Back to answer" control. The composer sticks to the bottom and respects the safe area. Touch targets are 44 px. |
| 768 to 1023 px | Document rail collapsed to icons; reader and conversation side by side. |
| 1024 px and up | Full three-region workspace. |
| 1440 px and up | Content widths hold; margins grow. |

No horizontal scrolling at 320 px. Check every screen at 390, 768 and 1440 px.

---

## 9. Accessibility

Target: WCAG 2.2 AA.

- Everything works from the keyboard. Visible `:focus-visible` ring: 2 px indigo, 2 px offset.
- A skip link, landmarks and one `h1` per page.
- Citations are buttons with full labels. The cited text is also in the Sources list as real text, so the evidence never depends on seeing the PDF canvas.
- Progress and results are announced through polite live regions.
- Status is never colour alone: an icon and words every time.
- Usable at 200% zoom and with text spacing overrides.
- Links navigate; buttons act. No `div` with a click handler.
- Destructive actions are confirmed and state their consequences.

---

## 10. Voice

Plain, specific and calm. The product reports; it does not perform.

| Write | Not |
|---|---|
| Not found in your documents | Oops! I couldn't find that |
| 2 statements were removed because the cited text did not support them | Some content may be inaccurate |
| Delete permanently | Remove |
| Replace with a new version | Update |
| Ask | Send |
| Pages 87 and 88 are scanned images and were not read | Some pages could not be processed |
| Asking is paused until tomorrow. Reading and deleting still work. | Rate limit exceeded |

- Sentence case. Numerals for counts. No exclamation marks.
- The product does not say "I think" or "I believe". It says what the documents say and where.
- An error says what happened, then what to do.
- Never promise what the system cannot check: no "100% accurate", no "fully secure".

---

## 11. Do and do not

**Do**

- Start from the shadcn Sera style on Base UI and override it with the tokens above.
- Check `components/ui/` before writing a component, then the shadcn registry, then build.
- Give every screen its loading, empty, error and long-content states.
- Keep state the user would want to share or return to (document, page, pinned citation) in the URL.

**Do not**

- Add a second animated element to a page that already has its standout moment.
- Use coral for anything that is not evidence.
- Use gradients, glows, glass, bento grids, chat bubbles, sparkle icons or emoji.
- Round a corner, add a card around a list, or centre three equal feature cards.
- Show a confidence percentage, a fake typing effect or a progress bar that is not measuring something real.

---

## 12. For coding agents

1. Read this file and the path-scoped frontend rules before any interface task.
2. Use the shadcn skill and MCP server for component source and current API. On Base UI, composition uses the `render` prop, not `asChild`.
3. After any visual change, take Playwright screenshots at 390, 768 and 1440 px and look at them. Then run the keyboard pass on the changed screen.
4. Before calling interface work finished, run the Vercel `web-design-guidelines` review on the changed files and fix what it finds.
5. If a design decision here turns out wrong in practice, change this file in the same commit and say why.
