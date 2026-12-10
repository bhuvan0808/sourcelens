/**
 * Brand values that must be literal strings outside CSS (the browser's theme-color meta tag and
 * the share card). Everything else reads the tokens in app/globals.css. Source: BRAND.md.
 */

/** Night, the page background: the browser chrome colour. */
export const BRAND_NIGHT = "#0E081E";

/** The production address: social cards need absolute URLs (snippets/head-tags.html). */
export const BRAND_SITE_URL = "https://sourcelens-app.vercel.app";

/** The one-line description used in metadata and the footer. */
export const BRAND_DESCRIPTION =
  "Chat with your documents, videos and web pages. Every answer is checked against its source.";

/** The project's one external link (DESIGN.md: no other social links). */
export const SOURCE_CODE_URL = "https://github.com/bhuvan0808/sourcelens";
