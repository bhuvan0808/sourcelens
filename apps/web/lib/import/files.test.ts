import { describe, expect, it } from "vitest";

import { ImportFileError } from "./blocks";
import {
  checkRequestSize,
  classifyPaste,
  convertPastedText,
  fileImportKind,
  fileTooLargeMessage,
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

  it("gives pasted text a next step that is about pasting, not about files", () => {
    expect(() => convertPastedText("​​")).toThrow(
      "There is nothing to read in what you pasted. Paste the text again, or add it as a file.",
    );
  });
});

describe("size messages", () => {
  it("keeps the unit beside the number and says what to do next", () => {
    expect(fileTooLargeMessage("docx", 20_000_000)).toBe(
      "This Word file is larger than your limit of 20 MB. Compress or remove its images, or split it into smaller files.",
    );
    expect(fileTooLargeMessage("csv", 50_000_000)).toBe(
      "This CSV file is larger than your limit of 50 MB. Split it into smaller files.",
    );
  });

  it("tells a file from pasted text when the request is too large to send", () => {
    const request = {
      title: "Big",
      sourceKind: "text" as const,
      blocks: [{ type: "paragraph" as const, text: "x".repeat(5_000_000) }],
    };
    expect(() => checkRequestSize(request)).toThrow(/Split it into smaller files.$/);
    expect(() => checkRequestSize(request, "text")).toThrow(/Paste it in smaller parts.$/);
  });
});
