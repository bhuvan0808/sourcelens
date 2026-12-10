# SourceLens — Design contract

How SourceLens looks, moves and speaks. Read it before any interface work. If a screen needs something this file does not cover, extend the file first, then build.

- **Brand source of truth:** `sourcelens-brand-kit/sourcelens-brand/BRAND.md` (colours, logo, type; `tokens/tokens.css`; `preview.png`). Where this file and the brand disagree, the brand wins.
- **Implementation:** `apps/web/app/globals.css` is the only place colour values live. No hex value appears anywhere else in `apps/web`, except the logo's SVG (`components/brand/logo.tsx`, the kit's, never edited) and two literal strings in `components/brand/brand.ts` (theme colour, site URL).

## 1. Direction: clear, friendly and fast

A mainstream SaaS tool people already know how to use: a top bar, a left sidebar, a centred home with one card to start from. Dark by default, on night. The difference is the evidence, not the decoration.

1. **Obvious first step.** Every screen says what to do next in one line and offers one primary button.
2. **Evidence is visible.** Every claim shows its citation numbers; a citation opens the page and highlights the cited lines.
3. **Fast by default.** Server components first; no WebGL, canvas, particles, 3D, video backgrounds or animated blend modes.
4. **Calm colour.** Night surfaces, violet for action, coral only for evidence, one gradient glow per page at most.
5. **Honest.** No fake social proof (ratings, review counts, testimonials, social links we do not have), no third-party brand assets, nothing claimed that the system cannot check.

## 2. Tokens

Use the semantic names below (Tailwind classes `bg-*`, `text-*`, `border-*`). Never a hex value, never Tailwind's default palette (it is switched off), never `dark:`.

| Token | Dark (default) | Light | Use |
|---|---|---|---|
| `background` | `#0E081E` night | `#FFFFFF` | Page, top bar, main area |
| `card` | `#180B2F` | `#F8F5FD` | Cards, panels, dialogs, sheets |
| `sidebar` | `#180B2F` | `#F8F5FD` | Left sidebar |
| `popover` / `muted` / `secondary` / `input-background` | `#1F0E3A` | `#FFFFFF` | Menus, popovers, tooltips, inputs, skeletons, wells |
| `hover` (= `accent`) | violet 14% on surface | violet 6% on white | Hover and highlighted menu rows |
| `primary-soft` | violet 24% on night | violet 10% on white | Selected row, active sidebar item, active segmented tab |
| `border` | `#2B124E` | `#EDE2F9` | Decorative hairlines and dividers |
| `border-strong` / `input` / `primary-border` | `#78599F` (3.5:1) | `#888B98` / violet | Borders that must be seen: inputs, outline buttons, the dropzone |
| `foreground` | `#FFFFFF` (19.6:1) | `#0E081E` | Text |
| `foreground-soft` | `#E8D9F8` mist (14.7:1) | `#5A596A` | Secondary body text, descriptions |
| `muted-foreground` | `#888B98` (5.2–5.8:1) | `#5A596A` | Meta text, labels, icons |
| `primary` / `primary-hover` / `primary-foreground` | `#7D2ED6` / `#3507C3` / white | same | Fills only: buttons, active pills, checks, avatars |
| `link` / `ring` | `#B486E7` (7.0:1) | `#3507C3` / `#7D2ED6` | Links and focus rings |
| `citation` / `citation-foreground` | `#E56A6B` coral / night | same | Citation chips and numerals: coral fill, night text, never white |
| `citation-text` | `#E56A6B` | `#93454E` | Coral as text (rare) |
| `mark` / `mark-strong` | coral 38% / 55% | same | Highlighter on the white PDF page, mark under a cited sentence |
| `page` / `page-foreground` | white / night | same | The PDF page: it stays white inside the dark viewer |
| `overlay` | night 72% | night 40% | Behind dialogs and sheets |
| `status-success`, `status-warning`, `status-error` (+ `-soft`, `status-border`) | `#34D399`, `#FBBF24`, `#F43F5E` | `#047857`, `#B45309`, `#BE123C` | Status, always with an icon and words (approved, see below) |
| `gradient-glow` | `135deg, #3507C3 → #7D2ED6 55% → #E56A6B` | same | One static glow per page (`brand-glow`), never under text or on buttons |

Rules that come with the tokens:

- **Violet and indigo are fills, never text on night** (3.0:1 and 1.8:1). `text-primary` is wired to the `link` colour for that reason; prefer `text-link` in new code.
- **Coral means "this is the answer".** Only citation chips and numerals, highlighted lines, the mark under a cited sentence and at most one "found" badge (`Badge variant="citation"`). Never for buttons, never for errors.
- **Status colours (approved by the owner on 10 December 2026).** BRAND.md defines none; these were proposed and approved. Dark: success `#34D399` (10.2:1 on night), warning `#FBBF24` (11.7:1), error `#F43F5E` (5.3:1). Light: `#047857`, `#B45309`, `#BE123C` (5.5, 5.0 and 6.3:1 on white). They live in one place in `globals.css` (`--sl-status-*`, with tinted soft fills) and are used through `text-status-*`, `bg-status-*-soft` and `border-status-*`. Always pair status with an icon and words. The error rose stays clearly different from coral. Text on a filled error surface is night in the dark theme (white on `#F43F5E` is only 3.7:1). A destructive button is an outline in the error colour with a Trash icon and words that name the consequence.
- **Light sections:** add `data-theme="light"` plus `bg-background text-foreground` to a container; every token inside switches. The logo inside uses `variant="on-light"`.
- Legacy names from the old design still resolve (`paper`, `ink`, `rule`, `canvas`, `indigo`, `coral`, `verified`, `caution`, `danger`, …) so older screens keep working while they are restyled. Do not use them in new code.

## 3. Type

**Outfit** 600, letter-spacing −0.02em, for headings (it echoes the wordmark). **Inter** 400 for body and interface text, 500 and 600 for emphasis. **Geist Mono** only for `kbd` and code. All from `next/font/google` (self-hosted). `font-heading` is Outfit; `font-sans` is Inter; legacy `font-serif` renders Outfit.

| Utility | Size / line | Weight | Use |
|---|---|---|---|
| `type-display-xl` | clamp(36px, 5vw, 56px) / 1.08, Outfit | 600 | The home headline |
| `type-display` | 32 / 1.2, Outfit | 600 | Page titles |
| `type-title` | 20 / 1.35, Outfit | 600 | Section, card and dialog titles |
| `type-reading` | 16 / 1.65 | 400 | Answers, briefs, long text |
| `type-quote` | 15 / 1.6 | 400 | Quoted source text (with a left rule, not italics) |
| `type-ui` | 14 / 20 | 400–500 | Controls, lists |
| `type-ui-sm` | 13 / 18 | 400–500 | Secondary text |
| `type-label` | 13 / 18 | 500 | Small headings and eyebrows: sentence case, sans. No mono uppercase labels |
| `type-meta` | 12 / 16, tabular numbers | 400 | Pages, versions, counts, dates |
| `type-cite` | 11, superscript, tabular | 600 | Citation numerals |

`h1`–`h4` default to Outfit 600 −0.02em; a type utility overrides it. Sentence case everywhere. Inputs are at least 16 px on touch devices. `text-wrap: balance` on headings, `pretty` on paragraphs. Reading text stays within `max-w-measure` (66ch). `typeset-answer` and `typeset-page` style long text.

## 4. Space, radius, elevation

- **Spacing:** 4 px base; steps 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 96. Page gutters `px-gutter`; home column `max-w-home` (960 px); wide pages `max-w-page` (1200 px).
- **Radius:** base 12 px (`rounded-xl`). Cards, dialogs and the tool card 16 px (`rounded-2xl`); buttons and inputs 10 px (`rounded-lg`); menu and sidebar items 8 px (`rounded-md`); pills, avatars and badges full.
- **Elevation:** on night, borders do most of the work. `shadow-card` on cards; `shadow-raised` on menus, popovers, dialogs, sheets and the tool card; `shadow-page` on a PDF page. Values switch with the theme.
- **Glow:** `brand-glow` (the brand gradient, blurred, static) on one empty `aria-hidden` element behind an opaque card. The home tool card has it; no other page needs one.

## 5. Iconography

lucide-react only, stroke 1.75 (set globally), 16 px in controls and lists, 20 px in feature cards and empty states. Icons sit beside words; an icon-only button has an `aria-label` and a tooltip. One icon per source kind, from `components/shell/source-icon.tsx` (`sourceIcon(kind)`, `<SourceIcon kind>`, `SOURCE_LABELS`): pdf FileText, docx FileType, pptx Presentation, text Type, markdown FileCode, csv Sheet, html Code, web Globe, youtube MonitorPlay. Tools: Chat MessageCircle, Summary ListChecks, Flashcards Layers, Slides Presentation, AI Writer PenLine, Research Telescope. No emoji, no sparkle icons on answers, no third-party logos (lucide has no YouTube or GitHub marks, and we do not add any). One exception: "Continue with Google" on `/sign-in` shows Google's standard multicolour "G" (`app/sign-in/google-g.tsx`, Google's four colours), because Google's sign-in branding guidelines require it on that button; besides the logo, it is the only component with hex values.

## 6. Components (`components/ui`, Base UI with the `render` prop, never `asChild`)

- **Button:** `default` (violet, indigo on hover, white text), `outline` (strong border, transparent), `secondary` (raised fill), `ghost`, `link` (link colour, underlined), `destructive` (an outline in the error colour; always with a Trash icon). Sizes `xs` 28, `sm` 32, `default` 36, `lg` 44, `icon` 36; 44 px on coarse pointers. One primary button per view.
- **Input / Textarea:** `input-background`, 1 px `input` border, 10 px radius, 40 px high (44 px on coarse pointers); focus turns the border to `ring` with a soft `ring` halo. The label sits above; an error sits below with an icon and a sentence that says what to do.
- **Page header** (`components/common/page-header.tsx`): the page's one `h1` in `type-display`, an optional eyebrow as a small `primary-soft` pill (sentence case, sans), the description in `foreground-soft`, actions on the right. No rule under it, no section numbers anywhere; long pages use `SectionTitle` (a short violet bar before an Outfit `h2`).
- **Pill tabs:** `TabsList variant="pills"`: rounded-full triggers with an icon and a label; the active one is primary fill with white text; hover `hover`. `line` stays for dense in-page tabs; `segmented` for two or three options.
- **Card:** `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter` (`components/ui/card.tsx`): `card` surface, hairline border, 16 px radius. A card that is a link adds `hover:border-border-strong hover:bg-hover`.
- **Dropzone:** 1.5 px dashed `primary-border`, 16 px radius, `dropzone-fill`; on drag-over the border turns solid `ring` and the fill `primary-soft`. Always has an Upload button (the keyboard path) and lists the accepted types.
- **Badge:** rounded-full, 12 px medium: `default` (primary-soft), `secondary`, `outline`, `success`, `warning`, `destructive` (in the approved status colours), `citation` (coral, night text; evidence only).
- **Menus, popovers, tooltips:** `popover` surface, border, 12 px radius (tooltips 8), `shadow-raised`; items 8 px radius, `hover` when highlighted. Tooltips only name things.
- **Dialogs and sheets:** `card` surface, 16 px radius (sheets square to their edge), title in `type-title`, `overlay` behind. A destructive dialog lists exactly what will be removed, with counts; focus starts on Cancel.
- **Sidebar items** (`components/shell/sidebar/sidebar-item.tsx`): 36 px rows (44 on touch), 8 px radius, 16 px icon + label in `foreground-soft`; hover `hover`; active `primary-soft`, white text, `aria-current="page"`. Section headings use `type-label` in `muted-foreground`.
- **Empty states** (`components/common/empty-state.tsx`): centred on a card, a 20 px icon in a `primary-soft` circle, a short line that names the state, one sentence, one action.
- **Toasts (Sonner):** `popover` surface, strong border, 12 px radius; one at a time; confirmations and undo only. Anything the user must act on is inline.
- **Kbd:** Geist Mono 12 px, strong border, raised fill, 6 px radius: `Ctrl` + `V`.
- **Logo** (`components/brand/logo.tsx`): `<Logo variant height markOnly title className>`. `variant` by background: `on-dark` on night, `card` and `popover`; `on-light` on white; `mono` (currentColor) on violet, indigo, coral or a photo. Full logo at least 24 px tall, the mark (`<LogoMark>`, or `markOnly`) at least 20 px; clear space 36% of the mark's height on every side. Its accessible name is "SourceLens"; pass `title=""` when it is decorative beside an equivalent name. Never retype "SourceLens" as text next to the mark, never recolour, stretch, outline or add a glow to it.

## 7. Layout

**App shell** (`components/shell/app-shell.tsx`): "/" and the signed-in pages. Not on `/how-it-works`, `/privacy`, `/sign-in` or the error pages, which use the top bar without the sidebar.

```
+----------------------------------------------------------------------------+
| [=] [logo]  [+ New]          (header slot)            Sign in  Get started  |  56
+-------------------+--------------------------------------------------------+
| [+ New chat]      |                                                        |
| Chats             |        Chat with any document, video or web page       |
|  Contract terms   |                                                        |
| Documents         |   +-- tool card (glow behind) -----------------------+  |
|  [doc] Supplier   |   | (Chat) Summary Flashcards Slides AI Writer Research|
|  All documents    |   |  Chat with any [file], [video] or [website]       |  |
| Tools             |   |  [ dashed dropzone ]   [ paste box            ]   |  |
|  Chat, Summary..  |   +---------------------------------------------------+  |
| Sources           |      Try it with sample documents                      |
|  YouTube, Web     |   feature cards · how it works · questions · footer    |
| [sign-in card]    |                                                        |
+-------------------+--------------------------------------------------------+
      256 px
```

- **Top bar** (`top-bar.tsx`): 56 px, `background`, bottom border, sticky. Left: sidebar toggle (PanelLeft, labelled), the logo as one link to "/" (the mark alone under 640 px), a "New" outline button to `/?new=1`. Middle: `HeaderSlot` (one line of page context; the workspace does not use it, see Workspace). Right: "Sign in" (ghost) and "Get started" (primary) when signed out; the account menu when signed in (initial avatar, "Guest" badge, Library, Receipts, Account, link Google for guests, Sign out).
- **Sidebar** (`app-sidebar.tsx`): 256 px, `sidebar` colour, docked from 1024 px and toggled from the top bar. The choice is kept in the cookie `sl-sidebar=open|closed` (SameSite=Lax, a year; `components/shell/sidebar-cookie.ts`), which the "/" and signed-in layouts read, so the server renders the sidebar the way the person left it and nothing moves after load. Below 1024 px a sheet from the left that traps focus and closes on Escape or after a click. Sections: New chat, Chats (recent 20), Documents (`sidebar/sidebar-documents.tsx`, the folders work extends it), Tools (`/?tool=…`), Sources (`/?source=youtube|web`); at the bottom a sign-in card (signed out) or the guest notice (guests), then Library, Receipts, Account. Signed out, it makes no API call.
- **Home** (`app/(home)/page.tsx`): centred column, max 960 px: a white Outfit headline (no gradient text: the indigo end is unreadable on night), the subtitle, the tool card (`components/home/tool-card.tsx`, wired by `components/import/home-tool-card.tsx`), "Try it with sample documents", four feature cards, three steps, questions (native `<details>`), then the footer. The tool card's six pills wrap (two rows on a phone) rather than scroll, so every tool stays visible.
- **Library** (`components/library/`): the upload box takes every file the home takes (PDF, Word, PowerPoint, text, Markdown, CSV, HTML), one at a time. A PDF keeps the library's own upload (progress in place, "is this a new version of …?"); any other file goes through the home's import path (`lib/import/use-import-source.ts` with `stay`), so it is converted in the browser and stays on the page, where the list shows it while it is read. Web pages, videos and pasted text come in through "Add". "Replace with a new version" in a row's menu says "From a PDF, for now".
- **Workspace** (`components/workspace/workspace.tsx`): fills the height below the top bar (`h-app`, or `flex-1 min-h-0` inside `main`); the shell sidebar holds documents and chats, so the workspace has no rail of its own. From 1024 px two resizable panes: the document on the left, the panel on the right (420 px to start, 340 px to 60%). Below 1024 px a segmented control switches between "Document" and "Chat and tools"; a citation clicked in the panel switches to the document and offers "Back to …". Above the viewer, a document header (`document-header.tsx`): title, source chip (`sourceIcon`), "Open the original page" or "Open on YouTube" for web and video sources, the version badge, the status (indexing progress from real page counts, "Ready · N pages read", warnings as buttons that open the page) and the Brief toggle. YouTube documents add a collapsible "Watch the video" player (youtube-nocookie, nothing loads until opened); a citation that starts with a `[m:ss]` timestamp opens it at that second. The panel has pill tabs Chat, Summary, Flashcards, Slides, Writer, Research, kept in `?tool=`, always on one row: when the panel is narrower than 38rem the tabs that are not selected show their icon only (name in a tooltip and for screen readers), the selected one keeps its label, and the row scrolls sideways only on a 320 px phone. Each tool shows its options card (count, or instruction and scope) with Generate until a result exists; then the result is the main thing and the same fields sit in a small "Options" popover beside Regenerate. Keyboard focus follows the run: to Stop while it runs, then to the result's Regenerate (or the tool's heading), never back to the page. Every tool result is plain text with coral citation numerals that jump the viewer and highlight the cited lines. No footer: the shell draws none; pages that want it render `<SiteFooter />` themselves. The reader's canvas is `card`; the PDF page stays `page` white; the highlight fades in (no clip-path sweep over the blend layer).
- **Folders** (`components/folders/`): in the sidebar's Documents section each folder is a collapsible row (chevron, folder icon, name, count, a menu shown on hover or focus and always on touch at 44 px), "Unfiled" last; a document row can be dragged onto a folder with a mouse, and every document row has a "Move to folder" menu (the keyboard path). In the library, folder filter chips are `aria-pressed` toggle buttons kept in `?folder=`. Settings-style sections use `SettingsCard` (`components/account/settings-card.tsx`); long-form pages use `SectionTitle` (`components/marketing/section-title.tsx`).
- **Footer** (`site-footer.tsx`; home, `/how-it-works`, `/privacy`): the logo and one sentence; columns Tools, Sources, Product, Project (source code, the only external link); "© 2026 SourceLens". No ratings, no social icons.
- **Links and the security policy:** "/" and the signed-in pages carry a per-request nonce policy; `/how-it-works` and `/privacy` are static. A link from a static page to a nonce page is a full page load (`components/shell/document-link.tsx`); the top bar's `variant="public"` and the footer do this already.
- **Breakpoints:** under 640 px the logo becomes the mark; under 768 px one column, the tool card's boxes stack and touch targets are 44 px; under 1024 px the sidebar is a sheet. No horizontal scroll at 320 px.

## 8. States

- **Loading:** skeletons shaped like the content (`Skeleton`, static, no shimmer loop) inside a `role="status"` region with a label.
- **Progress:** named steps with a status icon and counts, announced politely. A progress bar only when it measures something real.
- **Errors:** what happened, then what to do, with the action as a button: "This web page could not be read. Check the address, or paste the text instead." Never raw error text, never document text in an error. Neutral styling (icon and words), never coral. In place of failed content, `ErrorState` (`components/common/error-state.tsx`): a card with the error icon in a soft error circle, the title, the sentence and the action. Loading lists use `LoadingRows`: static skeleton rows inside a card, shaped like the list.
- **Empty:** one sentence and one action ("No chats yet").

## 9. Motion

- 150–200 ms, `ease-out` (`cubic-bezier(0.22, 1, 0.36, 1)`); animate opacity and a small translate (4–8 px) only. Never `transition: all`.
- Hover colour changes may be instant. No loops except a spinner while something is actually working.
- No animated `mix-blend-mode`, `clip-path` or `filter` on large areas. The old landing's live proof animated a `clip-path` over a `mix-blend-mode: multiply` layer; that is the likely source of the live site's "GPU stall due to ReadPixels" console warnings (not reproduced here), and it is gone. The home's glow is a static blur; nothing on the home animates it.
- `<MotionConfig reducedMotion="user">` and the CSS `prefers-reduced-motion` block switch movement off.

## 10. Accessibility (WCAG 2.2 AA)

- Contrast as measured in BRAND.md and section 2: white, mist, gray, violet light and coral all pass on night, surface and raised; violet and indigo never carry text on night; white never sits on coral.
- A 2 px `ring` (violet light on dark) with a 2 px offset on every focusable element.
- Keyboard paths: skip link → top bar → sidebar → main. The dropzone opens the file picker from its Upload button; Enter in the paste box submits, Shift+Enter adds a line. Escape closes the mobile sidebar and every dialog.
- 44 px touch targets on coarse pointers. Landmarks: `header`, `nav` (sidebar, labelled), `main#main`, `footer`; one `h1` per page.
- Links navigate, buttons act. Status is never colour alone. Destructive actions are confirmed and state their consequences.

## 11. Product rules that stay

- Every claim shows its citation numbers. A citation opens the page and highlights the cited lines with `mark` (translucent coral, the brand's evidence colour; an earlier brief said yellow, the brand overrides it), plus a 2 px coral rule on the left of the block, so it is visible without colour.
- Titles, page numbers and quotes come from the database, never from model output.
- Answers and tool output render through the allow-listed Markdown component: no images, no links, no raw HTML.
- No fake social proof; no AI detector (its verdict cannot be checked against a source); no third-party logos, names, copy or SVGs: we take patterns from other products, never their assets. The only external link is the source code.

## 12. Voice

Plain, specific and friendly. Sentence case, numerals for counts, no exclamation marks. Write "Not found in your documents", not "Oops"; "Delete permanently", not "Remove"; "Ask", not "Send". Never promise what the system cannot check: no "100% accurate".

## 13. For coding agents

1. Check `components/ui/` first, then the shadcn registry (Base UI flavour), then build.
2. Use the tokens and utilities in `globals.css`; never a hex value, never `dark:`, never `text-primary` for body text on night (use `text-link`).
3. Use the `Logo` component for the brand, `sourceIcon` for source kinds, `SiteFooter` only on pages that are not the workspace.
4. After a visual change, screenshot 390, 768 and 1440 px and do a keyboard pass.
5. If a rule here is wrong in practice, change this file in the same change and say why.
