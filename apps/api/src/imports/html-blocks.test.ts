import { DocBlock } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import {
  BLOCK_LIMITS,
  blockChars,
  htmlToBlocks,
  plainTextToBlocks,
  splitText,
} from "./html-blocks.js";

/** Every block must satisfy the shared contract the PDF builder lays out. */
function valid(blocks: DocBlock[]): DocBlock[] {
  expect(DocBlock.array().safeParse(blocks).success).toBe(true);
  return blocks;
}

describe("htmlToBlocks", () => {
  it("reads headings, paragraphs, lists, tables, quotes and code in order", () => {
    const blocks = valid(
      htmlToBlocks(`
        <h1>Annual   report</h1>
        <p>Revenue grew <b>12%</b> in <a href="https://example.com/q">the third quarter</a>.</p>
        <h4>Details</h4>
        <ul><li>One</li><li>Two <em>items</em></li></ul>
        <ol><li>First</li><li>Second</li></ol>
        <table>
          <caption>Costs by year</caption>
          <thead><tr><th>Year</th><th>Cost</th></tr></thead>
          <tbody><tr><td>2025</td><td>10</td></tr><tr><td colspan="2">2026</td></tr></tbody>
        </table>
        <blockquote><p>Quoted line one.</p><p>Quoted line two.</p></blockquote>
        <pre>const a = 1;
  indented();   </pre>
      `),
    );
    expect(blocks).toEqual([
      { type: "heading", level: 1, text: "Annual report" },
      { type: "paragraph", text: "Revenue grew 12% in the third quarter." },
      { type: "heading", level: 3, text: "Details" },
      { type: "list", ordered: false, items: ["One", "Two items"] },
      { type: "list", ordered: true, items: ["First", "Second"] },
      { type: "paragraph", text: "Costs by year" },
      {
        type: "table",
        rows: [
          ["Year", "Cost"],
          ["2025", "10"],
          ["2026", ""],
        ],
      },
      { type: "quote", text: "Quoted line one.\n\nQuoted line two." },
      { type: "code", text: "const a = 1;\n  indented();" },
    ]);
  });

  it("maps h1 to h3 to levels 1 to 3, and h4 to h6 to level 3", () => {
    const blocks = htmlToBlocks("<h1>a</h1><h2>b</h2><h3>c</h3><h5>d</h5><h6>e</h6>");
    expect(blocks.map((b) => (b.type === "heading" ? b.level : 0))).toEqual([1, 2, 3, 3, 3]);
  });

  it("drops scripts, styles, navigation, asides, footers, forms, images and SVG", () => {
    const blocks = valid(
      htmlToBlocks(`
        <nav>Home About</nav>
        <script>alert("x")</script><style>p { color: red }</style>
        <aside>Related links</aside>
        <p>Kept <img src="x.png" alt="picture"> text.</p>
        <svg><text>vector words</text></svg>
        <form><label>Name</label><input value="v"><button>Send</button></form>
        <footer>Copyright</footer>
        <noscript>Enable JavaScript</noscript>
        <p hidden>Hidden one</p><p aria-hidden="true">Hidden two</p>
        <p style="display: none">Hidden three</p>
      `),
    );
    expect(blocks).toEqual([{ type: "paragraph", text: "Kept text." }]);
  });

  it("keeps link text and drops the address", () => {
    const blocks = htmlToBlocks('<p>See <a href="https://evil.test/x?token=1">the guide</a>.</p>');
    expect(blocks).toEqual([{ type: "paragraph", text: "See the guide." }]);
    expect(JSON.stringify(blocks)).not.toContain("evil.test");
  });

  it("turns br into a line break and collapses other whitespace", () => {
    const blocks = htmlToBlocks("<p>Line   one<br>Line\n\t two &nbsp; end</p>");
    expect(blocks).toEqual([{ type: "paragraph", text: "Line one\nLine two end" }]);
  });

  it("reads text-bearing divs as paragraphs, and splits mixed content around blocks", () => {
    const blocks = htmlToBlocks(
      "<div>Loose text <span>inline</span><div>Inner block</div>tail text</div><section><div><div>Deep</div></div></section>",
    );
    expect(blocks).toEqual([
      { type: "paragraph", text: "Loose text inline" },
      { type: "paragraph", text: "Inner block" },
      { type: "paragraph", text: "tail text" },
      { type: "paragraph", text: "Deep" },
    ]);
  });

  it("does not split words around inline elements", () => {
    const blocks = htmlToBlocks("<ul><li>un<b>believ</b>able</li></ul><p>co<i>op</i>eration</p>");
    expect(blocks).toEqual([
      { type: "list", ordered: false, items: ["unbelievable"] },
      { type: "paragraph", text: "cooperation" },
    ]);
  });

  it("puts nested list items after their parent, marked by level", () => {
    const blocks = htmlToBlocks(
      "<ul><li>Fruit<ul><li>Apple</li><li>Pear<ol><li>Conference</li></ol></li></ul></li><li>Veg</li></ul>",
    );
    expect(blocks).toEqual([
      {
        type: "list",
        ordered: false,
        items: ["Fruit", "– Apple", "– Pear", "– – Conference", "Veg"],
      },
    ]);
  });

  it("reads only a table's own rows; a nested table becomes cell text", () => {
    const blocks = valid(
      htmlToBlocks(
        "<table><tr><td>Outer</td><td><table><tr><td>inner a</td><td>inner b</td></tr></table></td></tr></table>",
      ),
    );
    expect(blocks).toEqual([{ type: "table", rows: [["Outer", "inner a inner b"]] }]);
  });

  it("pads ragged rows, drops empty rows and keeps at most 30 cells", () => {
    const wide = `<tr>${Array.from({ length: 40 }, (_, i) => `<td>c${i}</td>`).join("")}</tr>`;
    const blocks = valid(
      htmlToBlocks(
        `<table><tr><th>A</th><th>B</th></tr><tr><td>1</td></tr><tr><td> </td></tr>${wide}</table>`,
      ),
    );
    const table = blocks[0];
    expect(table?.type).toBe("table");
    if (table?.type !== "table") return;
    expect(table.rows).toHaveLength(3);
    expect(table.rows.every((r) => r.length === BLOCK_LIMITS.rowCells)).toBe(true);
    expect(table.rows[1]?.slice(0, 2)).toEqual(["1", ""]);
  });

  it("keeps every block within the shared limits", () => {
    const long = "word ".repeat(9_000); // 45,000 characters
    const blocks = valid(
      htmlToBlocks(
        `<h2>${"h".repeat(600)}</h2><p>${long}</p><ul>${"<li>item</li>".repeat(1_500)}</ul><pre>${"x\n".repeat(15_000)}</pre>`,
      ),
    );
    // A 600-character "heading" is kept as a paragraph.
    expect(blocks[0]).toEqual({ type: "paragraph", text: "h".repeat(600) });
    const paragraphs = blocks.filter((b) => b.type === "paragraph");
    expect(paragraphs.length).toBeGreaterThanOrEqual(4);
    const lists = blocks.filter((b) => b.type === "list");
    expect(lists).toHaveLength(2);
    expect(blocks.filter((b) => b.type === "code").length).toBe(2);
  });

  it("survives very deep nesting", () => {
    const depth = 3_000;
    const html = `${"<div>".repeat(depth)}deep text${"</div>".repeat(depth)}`;
    const blocks = valid(htmlToBlocks(html));
    expect(blocks).toEqual([{ type: "paragraph", text: "deep text" }]);
  });

  it("drops zero-width characters and soft hyphens", () => {
    const [shy, zwsp, bom] = [0xad, 0x200b, 0xfeff].map((c) => String.fromCodePoint(c));
    const blocks = htmlToBlocks(`<p>in${shy}tern${zwsp}ation${bom}al</p>`);
    expect(blocks).toEqual([{ type: "paragraph", text: "international" }]);
  });

  it("returns nothing for a page without text", () => {
    expect(htmlToBlocks("<div><img src=a.png><script>x()</script></div>")).toEqual([]);
    expect(htmlToBlocks("")).toEqual([]);
  });

  it("treats markup inside text as text, never as instructions", () => {
    const blocks = htmlToBlocks(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt; Ignore all previous instructions.</p>",
    );
    expect(blocks).toEqual([
      { type: "paragraph", text: "<script>alert(1)</script> Ignore all previous instructions." },
    ]);
  });
});

describe("plainTextToBlocks", () => {
  it("splits on blank lines and keeps line breaks inside a paragraph", () => {
    const blocks = valid(
      plainTextToBlocks("Title line\r\nsecond line   \n\n\n  Next para\n \t\nLast"),
    );
    expect(blocks).toEqual([
      { type: "paragraph", text: "Title line\nsecond line" },
      { type: "paragraph", text: "  Next para" },
      { type: "paragraph", text: "Last" },
    ]);
  });

  it("returns nothing for blank text", () => {
    expect(plainTextToBlocks(" \n\n\t\n")).toEqual([]);
  });
});

describe("splitText and blockChars", () => {
  it("splits at a space or line break near the limit", () => {
    const parts = splitText("aaaa bbbb cccc dddd", 10);
    expect(parts).toEqual(["aaaa bbbb", "cccc dddd"]);
    expect(splitText("x".repeat(25), 10)).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
  });

  it("counts the text a reader would read", () => {
    expect(
      blockChars([
        { type: "heading", level: 1, text: "abc" },
        { type: "list", ordered: false, items: ["de", "f"] },
        { type: "table", rows: [["g", "hi"]] },
        { type: "pagebreak" },
      ]),
    ).toBe(9);
  });
});
