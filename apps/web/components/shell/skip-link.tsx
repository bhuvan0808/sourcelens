/** The first focusable element on every page. Each layout's <main> has id="main". */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only z-50 bg-primary px-4 py-2 type-ui font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
    >
      Skip to content
    </a>
  );
}
