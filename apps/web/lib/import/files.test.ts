import { describe, expect, it } from "vitest";

import { ImportFileError } from "./blocks";
import {
  classifyPaste,
  convertPastedText,
  fileImportKind,
  titleFromFileName,
  titleFromText,
} from "./files";

describe("fileImportKind", () => {
  it("knows every accepted extension, in any case", () => {
    const kinds = [
      "a.pdf",
      "b.DOCX",
      "c.pptx",
      "d.txt",
      "e.md",
      "f.markdown",
      "g.csv",
      "h.html",
      "i.HTM",
      "j.exe",
      "noextension",
    ].map((name) => fileImportKind({ name, type: "" }));
    expect(kinds).toEqual([
      "pdf",
      "docx",
      "pptx",
      "text",
      "markdown",
      "markdown",
      "csv",
      "html",
      "html",
      null,
      null,
    ]);
    expect(fileImportKind({ name: "scan", type: "application/pdf" })).toBe("pdf");
  });
});

describe("titles", () => {
  it("uses the file name without its extension", () => {
    expect(titleFromFileName("Q3   report.final.docx")).toBe("Q3 report.final");
    expect(titleFromFileName(".md")).toBe("Untitled document");
    expect(titleFromFileName(`${"x".repeat(300)}.txt`)).toHaveLength(200);
  });

  it("uses the first line of pasted text, at most 60 characters", () => {
    expect(titleFromText("\n\n  Meeting notes  \nbody")).toBe("Meeting notes");
    const long = titleFromText(`${"word ".repeat(20)}\nrest`);
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("classifyPaste", () => {
  it("tells YouTube links, other links and text apart", () => {
    expect(classifyPaste("https://youtu.be/dQw4w9WgXcQ")).toBe("youtube");
    expect(classifyPaste(" https://www.youtube.com/watch?v=dQw4w9WgXcQ ")).toBe("youtube");
    expect(classifyPaste("https://example.com/report.pdf")).toBe("web");
    expect(classifyPaste("ftp://example.com")).toBe("text");
    expect(classifyPaste("see https://example.com for more")).toBe("text");
    expect(classifyPaste("   ")).toBeNull();
  });
});

describe("convertPastedText", () => {
  it("makes a text import titled by its first line", () => {
    expect(convertPastedText("Title line\nmore\n\nSecond")).toEqual({
      title: "Title line",
      sourceKind: "text",
      blocks: [
        { type: "paragraph", text: "Title line\nmore" },
        { type: "paragraph", text: "Second" },
      ],
    });
  });

  it("refuses text with nothing readable in it", () => {
    expect(() => convertPastedText("​​")).toThrow(ImportFileError);
  });
});
