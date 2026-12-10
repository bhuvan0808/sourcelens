# SourceLens brand kit

Logo, colours and ready-made files for the SourceLens site and everywhere else the brand appears. This is the "Night glow" version of the logo.

If you are handing this to Claude Code, give it `CLAUDE-CODE-PROMPT.md`. That prompt tells it to read this file first.

## What is in this folder

| Folder | What it holds | Use it for |
|---|---|---|
| `logo/` | The logo and the mark as SVG, four colour versions each | Anywhere you can use SVG: the site, apps, design tools, print |
| `logo/png/` | The same as PNG, 1600 px wide (mark: 512 px) | Email signatures, documents, slide decks, tools that reject SVG |
| `public/` | Favicons, app icons, web manifest, link-preview image | Copy all of it into the site's static root, unchanged |
| `social/` | Square avatar and app icon | Profile pictures, app listings |
| `tokens/` | Colours as CSS variables, JSON, and Tailwind v3/v4 | The site's stylesheet |
| `snippets/` | `Logo.tsx`, inline SVG, and `<head>` tags | Paste into the codebase |
| `preview.png` | One-page overview of the kit | A quick look without opening files |

## The logo

The mark is a 3 by 3 grid of dots. One dot is larger: the passage SourceLens found. The dots get brighter as they get closer to it.

### Colours of the logo

| Part | On dark (primary) | On light |
|---|---|---|
| Five outer dots | Violet `#7D2ED6` | Violet `#7D2ED6` |
| Three dots next to the large one | Coral `#E56A6B` | Coral `#E56A6B` |
| Large dot | White `#FFFFFF` | Night `#0E081E` |
| Wordmark | White `#FFFFFF` | Night `#0E081E` |
| Background | Night `#0E081E` | White `#FFFFFF` |

The only things that change between dark and light are the large dot and the wordmark. The violet and coral dots never change.

### Which file to use

| Situation | File |
|---|---|
| On the night background `#0E081E`, or the near-night surfaces `#180B2F` and `#1F0E3A` | `sourcelens-logo-on-dark.svg` |
| On white or a very light background | `sourcelens-logo-on-light.svg` |
| On violet, indigo, deep indigo, a photo, or any other dark colour | `sourcelens-logo-mono-white.svg` |
| On coral, or one-colour printing on light paper | `sourcelens-logo-mono-dark.svg` |
| Somewhere that cannot show transparency | `png/sourcelens-logo-on-night-background.png` (background and clear space built in) |
| Small square spaces (nav on mobile, loading states) | `sourcelens-mark-*.svg`, same four versions |
| Browser tab | The files in `public/`. Never scale the full logo down for this |

The colour logo is for night and white backgrounds only. On deep indigo the violet dots almost disappear (2.2:1), which is why every other background gets a one-colour version.

### Rules

- **Clear space.** Keep an empty margin on every side equal to the diameter of the large dot (36% of the mark's height).
- **Minimum size.** Full logo: 24 px tall on screen (about 130 px wide). Mark alone: 20 px. Smaller than that, use the favicon files, which are drawn with heavier dots.
- **Proportions.** The full logo is 5.41 times as wide as it is tall. Set the height and let the width follow.
- **The wordmark is a drawing, not text.** It is outlined in the SVG files, so it needs no font. Do not retype "SourceLens" in a font and place it next to the mark.
- **Do not** recolour individual dots, move or resize the large dot, rotate or stretch the logo, add shadows, glows or outlines, or place the colour version on a mid-tone or busy background.

## Colour palette

### Brand colours

These six came from you and are the source of truth.

| Name | Hex | Role |
|---|---|---|
| Night | `#0E081E` | Page background, logo background |
| Deep indigo | `#2E0E78` | Filled sections and bands, always with white text |
| Indigo | `#3507C3` | Hover and pressed state of the primary colour, strong fills |
| Violet | `#7D2ED6` | Primary brand colour: buttons, active states, selected items |
| Coral | `#E56A6B` | Accent: highlighted passages, citation chips, "found it" moments |
| Gray | `#888B98` | Muted text on dark |

### Derived shades

Six colours do not cover a whole interface, so these were mixed from the palette. They are additions, not part of what you supplied. Change them freely.

| Name | Hex | Made from | Role |
|---|---|---|---|
| Surface | `#180B2F` | Night + 9% violet | Cards, panels |
| Surface raised | `#1F0E3A` | Night + 15% violet | Menus, popovers, inputs |
| Border | `#2B124E` | Night + 26% violet | Hairlines and decorative dividers |
| Border strong | `#78599F` | Night + 64% violet light | Input outlines and any border that must be seen |
| Violet light | `#B486E7` | Violet + 42% white | Links and focus rings on dark |
| Mist | `#E8D9F8` | White + 18% violet | Secondary text on dark |
| Light surface | `#F8F5FD` | White + 5% violet | Cards in the light theme |
| Light border | `#EDE2F9` | White + 14% violet | Hairlines in the light theme |
| Gray dark | `#5A596A` | Gray + 38% night | Muted text in the light theme |
| Coral dark | `#93454E` | Coral + 38% night | Coral-toned text in the light theme |

### Themes

Dark is the default, because the logo lives on night. The light theme is for documents, emails and any light sections. All of this is in `tokens/tokens.css` as `--sl-*` variables.

| Role | Dark (default) | Light |
|---|---|---|
| Background | `#0E081E` | `#FFFFFF` |
| Surface | `#180B2F` | `#F8F5FD` |
| Surface raised | `#1F0E3A` | `#FFFFFF` |
| Border | `#2B124E` | `#EDE2F9` |
| Border strong | `#78599F` | `#888B98` |
| Text | `#FFFFFF` | `#0E081E` |
| Text soft | `#E8D9F8` | `#5A596A` |
| Text muted | `#888B98` | `#5A596A` |
| Primary / hover | `#7D2ED6` / `#3507C3` | same |
| Text on primary | `#FFFFFF` | same |
| Accent | `#E56A6B` | same |
| Text on accent | `#0E081E` | same |
| Accent as text | `#E56A6B` | `#93454E` |
| Link | `#B486E7` | `#3507C3` |
| Focus ring | `#B486E7` | `#7D2ED6` |

There is also a gradient, `linear-gradient(135deg, #3507C3 0%, #7D2ED6 55%, #E56A6B 100%)`, for one hero element or illustration per page. Do not put text on it and do not use it for buttons.

### Contrast

Measured WCAG contrast ratios. Body text needs 4.5:1. Large text (24 px and up) and interface shapes need 3:1.

| Pair | Ratio | Verdict |
|---|---|---|
| White on night | 19.6:1 | Any text |
| Mist `#E8D9F8` on night | 14.7:1 | Any text |
| Gray on night / surface / surface raised | 5.8 / 5.5 / 5.2:1 | Any text |
| Violet light `#B486E7` on night / surface raised | 7.0 / 6.4:1 | Any text |
| Coral on night / surface raised | 6.2 / 5.6:1 | Any text |
| **Violet on night** | 3.0:1 | Shapes and large text only. Not body text |
| **Indigo on night** | 1.8:1 | Do not use |
| White on violet / indigo / deep indigo | 6.5 / 10.7 / 14.5:1 | Any text |
| Night on coral | 6.2:1 | Any text |
| **White on coral** | 3.2:1 | Large text only. Use night text on coral |
| Border strong `#78599F` on night | 3.5:1 | Input outlines |
| Night on white / light surface | 19.6 / 18.2:1 | Any text |
| Gray dark `#5A596A` on white / light surface | 6.8 / 6.3:1 | Any text |
| **Gray `#888B98` on white** | 3.4:1 | Large text and icons only |
| Indigo on white | 10.7:1 | Any text |
| Violet on white / light surface | 6.5 / 6.0:1 | Any text |
| **Coral on white** | 3.2:1 | Shapes only. For text use coral dark |
| Coral dark `#93454E` on white / light surface | 6.6 / 6.1:1 | Any text |

### How to use the colours

- Violet is the action colour. Coral is the "this is the answer" colour. Keep coral rare so it keeps that meaning: cited passages, citation numbers, one badge.
- Do not use coral for errors. The palette has no success, warning or error colours. Pick them separately and keep the error red clearly different from coral.
- Indigo and deep indigo are fills that carry white text. They are too dark to be text or icons on night.

## Typography

- **Wordmark:** Outfit SemiBold (600), letter-spacing -0.02em. Already outlined in the logo files.
- **Headings:** Outfit 600, letter-spacing -0.02em, so headings echo the wordmark.
- **Body:** Inter 400, with 500 and 600 for emphasis. This is a suggestion. The palette you supplied did not include fonts, so swap it if the site already has a body font.

Both are free on Google Fonts under the Open Font License. `snippets/head-tags.html` has the link tag. In a project with a package manager, `@fontsource/outfit` and `@fontsource/inter` do the same job without a third-party request.

## Putting it on the site

1. Copy everything in `public/` to the folder the site serves static files from, without renaming anything. `site.webmanifest` refers to the icon files by name.
2. Add the tags in `snippets/head-tags.html` to every page's `<head>`. Replace `https://YOUR-DOMAIN` with the real address.
3. Load `tokens/tokens.css`. With Tailwind, also add `tailwind-v4-theme.css` (v4) or `tailwind-v3-colors.js` (v3).
4. Use `snippets/Logo.tsx` in React projects, or the SVG in `snippets/logo-inline.html` anywhere else.

| File in `public/` | Size | Purpose |
|---|---|---|
| `favicon.ico` | 16, 32, 48 px | Browser tab, older browsers |
| `favicon.svg` | Vector | Browser tab, modern browsers |
| `favicon-16x16.png`, `favicon-32x32.png` | 16, 32 px | Fallbacks |
| `apple-touch-icon.png` | 180 px | iPhone and iPad home screen |
| `icon-192.png`, `icon-512.png` | 192, 512 px | Android and installed web app |
| `icon-maskable-512.png` | 512 px | Android adaptive icon (safe area respected) |
| `site.webmanifest` | | Names the app and its icons |
| `og-image.png` | 1200 x 630 px | The picture shown when a link is shared |

## Other places

| Where | File |
|---|---|
| Profile picture on X, LinkedIn, GitHub, WhatsApp | `social/avatar-1024.png` (square; the mark stays inside a circular crop) |
| App store or launcher icon | `social/app-icon-1024.png`, or `social/app-icon.svg` |
| Email signature on a white background | `logo/png/sourcelens-logo-on-light.png`, shown at 120 to 160 px wide |
| Slides, PDFs and documents with a white page | `logo/sourcelens-logo-on-light.svg` |
| Dark slides, video end cards | `logo/sourcelens-logo-on-dark.svg` on `#0E081E` |
| Stamps, engraving, single-colour print | `logo/sourcelens-logo-mono-dark.svg` or `-mono-white.svg` |

## What you have not seen before

A few things here were decided while building this kit and were not on the design canvas. Check that you are happy with them.

- **The light-background logo.** The canvas showed only the dark version. On light, the large dot and wordmark become night `#0E081E`.
- **The derived shades and the role each colour plays** in the themes above.
- **Inter as the body font.**
- **No status colours** (success, warning, error) are defined.
- **No trademark check** has been done on the mark.
