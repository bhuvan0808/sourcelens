/**
 * The first focusable element on every page. Each layout's <main> has id="main". The padding is
 * `focus:` too: `focus:not-sr-only` resets padding to 0 and would win over a plain `px-4 py-2`.
 */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only z-50 rounded-lg bg-primary type-ui font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:px-4 focus:py-2"
    >
      Skip to content
    </a>
  );
}
