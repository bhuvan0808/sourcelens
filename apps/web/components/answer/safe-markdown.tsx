import Markdown from "react-markdown";

/**
 * Elements model-written text may render (CLAUDE.md invariant 18). Everything else is unwrapped
 * to its text, or dropped when it has none: no links, no images, no headings, no tables, no
 * raw HTML. GitHub-flavoured Markdown is deliberately not enabled; none of its extras (tables,
 * autolinks, footnotes, strikethrough) is on the list, and unwrapping a table would run its
 * cells together.
 */
const BLOCK_ELEMENTS: readonly string[] = [
  "p",
  "strong",
  "em",
  "ul",
  "ol",
  "li",
  "code",
  "br",
  "blockquote",
];

/** Inside a sentence only phrasing elements may appear, so the paragraph around it stays valid. */
const INLINE_ELEMENTS: readonly string[] = ["strong", "em", "code", "br"];

/** No URL survives, even on an element that is about to be removed. */
function dropUrl(): string {
  return "";
}

/**
 * Renders model-written Markdown through an allow-list: p, strong, em, ul, ol, li, code, br and
 * blockquote; HTML skipped; disallowed elements unwrapped; links and images never rendered.
 * `inline` keeps only strong, em, code and br, for text that sits inside a sentence. Quotes,
 * titles and page numbers never go through here: they come from the database as plain text.
 */
export function SafeMarkdown({ children, inline = false }: { children: string; inline?: boolean }) {
  return (
    <Markdown
      allowedElements={inline ? INLINE_ELEMENTS : BLOCK_ELEMENTS}
      unwrapDisallowed
      skipHtml
      urlTransform={dropUrl}
    >
      {children}
    </Markdown>
  );
}
