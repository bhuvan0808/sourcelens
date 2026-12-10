import { TopBar } from "@/components/shell/top-bar";

/**
 * The top bar for pages outside the app shell (/how-it-works, /privacy, /sign-in): the logo, "New",
 * How it works, Privacy, and Sign in / Get started. Every link to a page with a nonce policy is a
 * full page load (see TopBar).
 */
export function MarketingHeader() {
  return <TopBar variant="public" />;
}
