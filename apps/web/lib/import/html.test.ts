import { describe, expect, it } from "vitest";

import { type HtmlNode, nodeToBlocks } from "./html";

// A tiny stand-in for DOM nodes: the walk reads only nodeType, nodeName, textContent,
// childNodes and attributes, so no browser DOM is needed.
function text(value: string): HtmlNode {
  return { nodeType: 3, nodeName: "#text", textContent: value, childNodes: [] };
}

function el(name: string, children: HtmlNode[] = [], attrs: Record<string, string> = {}): HtmlNode {
  return {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    childNodes: children,
    get textContent() {
      return children.map((child) => child.textContent ?? "").join("");
    },
    getAttribute: (key) => attrs[key] ?? null,
    hasAttribute: (key) => key in attrs,
  };
}

describe("nodeToBlocks", () => {
  it("maps headings, paragraphs, lists, tables, quotes and code in order", () => {
    const body = el("body", [
      el("h1", [text("Title")]),
      el("p", [
        text("Hello "),
        el("a", [text("world")], { href: "https://example.com" }),
        text("."),
      ]),
      el("h5", [text("Small")]),
      el("ul", [
        el("li", [text("One")]),
        el("li", [text("Two"), el("ol", [el("li", [text("Inner")])])]),
      ]),
      el("table", [
        el("caption", [text("Costs")]),
        el("thead", [el("tr", [el("th", [text("Item")]), el("th", [text("Cost")])])]),
        el("tbody", [el("tr", [el("td", [text("Pens")]), el("td", [text("3")])])]),
      ]),
      el("blockquote", [el("p", [text("Quoted")])]),
      el("pre", [text("  code()\n")]),
    ]);
    expect(nodeToBlocks(body)).toEqual([
      { type: "heading", level: 1, text: "Title" },
      { type: "paragraph", text: "Hello world." },
      { type: "heading", level: 3, text: "Small" },
      { type: "list", ordered: false, items: ["One", "Two", "– Inner"] },
      { type: "paragraph", text: "Costs" },
      {
        type: "table",
        rows: [
          ["Item", "Cost"],
          ["Pens", "3"],
        ],
      },
      { type: "quote", text: "Quoted" },
      { type: "code", text: "  code()" },
    ]);
  });

  it("drops scripts, styles, navigation and hidden elements", () => {
    const body = el("body", [
      el("script", [text("alert(1)")]),
      el("style", [text("p{}")]),
      el("nav", [text("Menu")]),
      el("div", [text("Hidden")], { hidden: "" }),
      el("p", [text("Shown")], { style: "color: red" }),
      el("p", [text("Gone")], { style: "display: none" }),
      el("span", [text("aria")], { "aria-hidden": "true" }),
    ]);
    expect(nodeToBlocks(body)).toEqual([{ type: "paragraph", text: "Shown" }]);
  });

  it("keeps line breaks inside a paragraph", () => {
    const body = el("body", [el("p", [text("a"), el("br"), text("b")])]);
    expect(nodeToBlocks(body)).toEqual([{ type: "paragraph", text: "a\nb" }]);
  });
});
