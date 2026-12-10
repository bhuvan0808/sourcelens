# Prompt for Claude Code

How to use this:

1. Unzip the kit so the `sourcelens-brand/` folder sits in the root of your project.
2. Open Claude Code in that project.
3. Paste everything in the first block below.
4. Optional: paste the second block into your project's `CLAUDE.md` so the brand rules apply to all future work.

## 1. The prompt

```text
Apply the SourceLens brand to this site. The brand kit is in ./sourcelens-brand/.

Read sourcelens-brand/BRAND.md in full before you change anything. It is the source of
truth for the logo, the colours and where each file goes. If anything in this prompt
seems to disagree with it, BRAND.md wins.

Start by looking at the project and telling me, briefly:
- the framework and how pages set their <head> or metadata
- the styling approach (plain CSS, CSS modules, Tailwind and which major version, a
  component library, and so on)
- the folder static files are served from
- where a logo, favicon, brand colours or fonts are already defined
Then carry on without waiting for me, unless something below says to ask.

Do the following.

1. Static files
   Copy every file in sourcelens-brand/public/ into the static root, keeping the file
   names. Remove or replace any existing favicon, app icon, manifest and social share
   image, including framework-generated defaults.

2. Head tags and metadata
   Add what is in sourcelens-brand/snippets/head-tags.html to every page, using this
   framework's own mechanism rather than pasting raw tags where the framework has a
   better way. Replace https://YOUR-DOMAIN with the production URL. If you cannot find
   it in the project, ask me. Set the browser theme colour to #0E081E.

3. Colour tokens
   Add sourcelens-brand/tokens/tokens.css to the global styles. It defines --sl-*
   variables, dark theme by default and a light theme under [data-theme="light"].
   If the project uses Tailwind, check the installed major version in package.json and
   wire in tokens/tailwind-v4-theme.css (v4) or tokens/tailwind-v3-colors.js (v3).
   If the project already has a token or theme system (for example shadcn/ui
   variables), map the SourceLens roles onto it instead of running two systems side by
   side, and tell me the mapping you chose.

4. Logo
   Create one reusable logo component. In React, start from
   sourcelens-brand/snippets/Logo.tsx. Otherwise adapt the SVG in
   sourcelens-brand/snippets/logo-inline.html. Then use it everywhere the site shows a
   logo or the product name as a logo: header, footer, sign-in and sign-up pages,
   loading and empty states, error pages, emails. Replace every old logo and every
   text-only logo. Pick the variant by background, following the "Which file to use"
   table in BRAND.md. Respect the minimum size and clear space rules.

5. Colours across the site
   Replace hard-coded colours with the role variables (--sl-bg, --sl-surface, --sl-text,
   --sl-primary, --sl-accent and the rest). The site is dark by default, on #0E081E.
   Follow the contrast table in BRAND.md. In particular:
   - never use violet #7D2ED6 or indigo #3507C3 as body text on the night background
   - text on a coral fill is night #0E081E, not white
   - coral is the highlight colour for cited passages and citation markers, so keep it
     rare, and never use it for errors
   - the palette has no success, warning or error colours. If the site needs them,
     propose three and wait for my OK before using them

6. Fonts
   Headings: Outfit, weight 600, letter-spacing -0.02em. Body: Inter. Load them with
   the framework's font tooling if it has one, otherwise use the link tag in
   head-tags.html. If the site already has a body font, keep it and tell me.

Do not:
- edit the geometry or colours inside any SVG in the kit
- rebuild the wordmark as live text
- recolour, rearrange or animate individual dots of the mark without asking me
- add new brand colours beyond those in BRAND.md without asking me

When you are done, check your work and report:
- run the project's build, type check and linter, and fix what you broke
- confirm /favicon.ico, /favicon.svg, /apple-touch-icon.png, /site.webmanifest and
  /og-image.png are all served, and that the head tags appear in the built HTML
- search the codebase for leftover old brand colours and old logo files and list any
  you left in place, with the reason
- list every file you added, changed or removed
- say plainly what you could not do or could not verify
```

## 2. Optional: brand rules for CLAUDE.md

```markdown
## SourceLens brand

The brand kit is in `sourcelens-brand/`. `sourcelens-brand/BRAND.md` is the source of truth.

- Logo: always use the shared Logo component. Never retype the wordmark as text, and never edit the SVGs.
  - `on-dark` on #0E081E and near-night surfaces, `on-light` on white, `mono` on any other colour.
  - Minimum height 24 px for the full logo, 20 px for the mark.
- Colours: use the `--sl-*` role variables from `tokens.css`, not raw hex values.
  - Background #0E081E (dark is the default theme). Primary #7D2ED6, hover #3507C3. Accent #E56A6B.
  - Violet and indigo are not text colours on the night background. Links on dark are #B486E7.
  - Text on coral is #0E081E. Coral marks cited passages and citations. It is never an error colour.
- Type: Outfit 600 with -0.02em tracking for headings, Inter for body.
- Ask before adding a brand colour, changing the logo, or introducing status colours.
```
