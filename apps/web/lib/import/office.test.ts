import { DocBlock } from "@sourcelens/shared";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { ImportFileError } from "./blocks";
import { docxToBlocks } from "./docx";
import { pptxToBlocks } from "./pptx";
import { parseXml } from "./xml";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

function wp(text: string, props = ""): string {
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

async function zipOf(files: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(files)) zip.file(path, content);
  return zip.generateAsync({ type: "uint8array" });
}

function valid(blocks: unknown[]) {
  for (const block of blocks) expect(DocBlock.safeParse(block).success).toBe(true);
}

describe("parseXml", () => {
  it("decodes entities, keeps CDATA and ignores a DOCTYPE", () => {
    const tree = parseXml(
      '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "boom">]><r a="1 &gt; 0"><t>A &amp; B &#x41;&#66;</t><![CDATA[<raw>]]><!-- c --><e/></r>',
    );
    const root = tree.children[0] as {
      name: string;
      attrs: Record<string, string>;
      children: unknown[];
    };
    expect(root.name).toBe("r");
    expect(root.attrs.a).toBe("1 > 0");
    expect(root.children[0]).toEqual({ name: "t", attrs: {}, children: ["A & B AB"] });
    expect(root.children[1]).toBe("<raw>");
    expect(root.children[2]).toEqual({ name: "e", attrs: {}, children: [] });
  });
});

describe("docxToBlocks", () => {
  it("reads headings by style name, lists by numbering format, tables and plain paragraphs", async () => {
    const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>
  ${wp("Annual review", '<w:pStyle w:val="Title"/>')}
  ${wp("Overview", '<w:pStyle w:val="Kop1"/>')}
  <w:p><w:r><w:t>Revenue grew </w:t></w:r><w:hyperlink><w:r><w:t>12%</w:t></w:r></w:hyperlink><w:r><w:tab/><w:t>this year.</w:t></w:r><w:del><w:r><w:delText>deleted</w:delText></w:r></w:del></w:p>
  ${wp("First point", '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')}
  ${wp("Sub point", '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>')}
  ${wp("Step one", '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>')}
  ${wp("Details", '<w:pStyle w:val="Heading3"/>')}
  <w:tbl>
    <w:tr><w:tc>${wp("Region")}</w:tc><w:tc>${wp("Sales")}</w:tc></w:tr>
    <w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${wp("All regions")}</w:tc></w:tr>
    <w:tr><w:tc>${wp("North")}</w:tc><w:tc>${wp("10")}${wp("units")}</w:tc></w:tr>
  </w:tbl>
  <w:sdt><w:sdtContent>${wp("Inside a content control")}</w:sdtContent></w:sdt>
  <w:sectPr/>
</w:body></w:document>`;
    const styles = `<w:styles ${W}>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
  <w:style w:type="paragraph" w:styleId="Kop1"><w:name w:val="heading 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/></w:style>
</w:styles>`;
    const numbering = `<w:numbering ${W}>
  <w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="11"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="11"/></w:num>
</w:numbering>`;
    const bytes = await zipOf({
      "[Content_Types].xml": "<Types/>",
      "word/document.xml": document,
      "word/styles.xml": styles,
      "word/numbering.xml": numbering,
    });
    const blocks = await docxToBlocks(bytes);
    expect(blocks).toEqual([
      { type: "heading", level: 1, text: "Annual review" },
      { type: "heading", level: 1, text: "Overview" },
      { type: "paragraph", text: "Revenue grew 12% this year." },
      { type: "list", ordered: false, items: ["First point", "– Sub point"] },
      { type: "list", ordered: true, items: ["Step one"] },
      { type: "heading", level: 3, text: "Details" },
      {
        type: "table",
        rows: [
          ["Region", "Sales"],
          ["All regions", ""],
          ["North", "10 units"],
        ],
      },
      { type: "paragraph", text: "Inside a content control" },
    ]);
    valid(blocks);
  });

  it("refuses a file that is not a Word document", async () => {
    await expect(docxToBlocks(new TextEncoder().encode("not a zip"))).rejects.toBeInstanceOf(
      ImportFileError,
    );
    await expect(docxToBlocks(await zipOf({ "a.txt": "x" }))).rejects.toThrow(/Word file/);
  });
});

const P =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function shape(type: string | null, paragraphs: string[]): string {
  const ph = type === null ? "" : type === "" ? "<p:ph/>" : `<p:ph type="${type}"/>`;
  return `<p:sp><p:nvSpPr><p:cNvPr id="2" name="s"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/>${paragraphs.join("")}</p:txBody></p:sp>`;
}

function ap(text: string, pPr = ""): string {
  return `<a:p>${pPr}<a:r><a:t>${text}</a:t></a:r></a:p>`;
}

function slide(shapes: string[]): string {
  return `<p:sld ${P}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shapes.join("")}</p:spTree></p:cSld></p:sld>`;
}

describe("pptxToBlocks", () => {
  it("reads slides in presentation order with titles, bullets, tables and notes", async () => {
    const first = slide([
      shape("ctrTitle", [ap("Quarterly plan")]),
      shape("subTitle", [ap("Team update")]),
      shape("sldNum", [ap("1")]),
    ]);
    const second = slide([
      shape("title", [ap("Goals")]),
      shape("", [
        ap("Grow sales"),
        ap("In the north", '<a:pPr lvl="1"/>'),
        ap("Plain line", "<a:pPr><a:buNone/></a:pPr>"),
      ]),
      shape(null, [ap("Numbered", '<a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr>')]),
      `<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody>${ap("Q1")}</a:txBody></a:tc><a:tc><a:txBody>${ap("Q2")}</a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody>${ap("5")}</a:txBody></a:tc><a:tc><a:txBody>${ap("7")}</a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
    ]);
    const notes = `<p:notes ${P}><p:cSld><p:spTree>${shape("sldImg", [])}${shape("body", [ap("Mention the hiring plan.")])}</p:spTree></p:cSld></p:notes>`;
    const bytes = await zipOf({
      // slide2.xml is shown first: the order comes from presentation.xml, not the file names.
      "ppt/presentation.xml": `<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>`,
      "ppt/_rels/presentation.xml.rels":
        '<Relationships><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>',
      "ppt/slides/slide2.xml": first,
      "ppt/slides/slide1.xml": second,
      "ppt/slides/_rels/slide1.xml.rels":
        '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
      "ppt/notesSlides/notesSlide1.xml": notes,
    });
    const blocks = await pptxToBlocks(bytes);
    expect(blocks).toEqual([
      { type: "heading", level: 1, text: "Slide 1: Quarterly plan" },
      { type: "paragraph", text: "Team update" },
      { type: "pagebreak" },
      { type: "heading", level: 1, text: "Slide 2: Goals" },
      { type: "list", ordered: false, items: ["Grow sales", "– In the north"] },
      { type: "paragraph", text: "Plain line" },
      { type: "list", ordered: true, items: ["Numbered"] },
      {
        type: "table",
        rows: [
          ["Q1", "Q2"],
          ["5", "7"],
        ],
      },
      { type: "quote", text: "Speaker notes: Mention the hiring plan." },
    ]);
    valid(blocks);
  });

  it("falls back to slide numbers when presentation.xml is missing", async () => {
    const bytes = await zipOf({
      "ppt/slides/slide10.xml": slide([shape("title", [ap("Ten")])]),
      "ppt/slides/slide2.xml": slide([shape("title", [ap("Two")])]),
    });
    const blocks = await pptxToBlocks(bytes);
    expect(
      blocks.filter((b) => b.type === "heading").map((b) => b.type === "heading" && b.text),
    ).toEqual(["Slide 1: Two", "Slide 2: Ten"]);
  });

  it("refuses a file without slides", async () => {
    await expect(pptxToBlocks(await zipOf({ "a.txt": "x" }))).rejects.toThrow(/no slides/);
  });
});
