// Smaller fixtures: a two-column article, a memo with a blank middle page, and the text that
// scanned.pdf shows only as an image.
import { esc, htmlDocument } from "./html.js";

export const TWO_COLUMN_TITLE = "Tidal Marshes as Carbon Stores: A Field Note";

export const TWO_COLUMN_ABSTRACT =
  "This note summarises three seasons of sediment sampling at a fictional estuary and compares the carbon held in restored marsh with the carbon held in a neighbouring grazed pasture. The restored marsh stored more carbon per hectare in every season we sampled.";

/** Body sections: [subheading, paragraphs]. Rendered in two columns that run across two pages. */
export const TWO_COLUMN_SECTIONS: Array<[string, string[]]> = [
  [
    "Background",
    [
      "Salt marshes trap fine sediment on every flooding tide. Plant roots and buried leaves add organic matter, and because the soil stays waterlogged, that matter decays slowly. Over decades the marsh platform rises with the sea and keeps a growing column of carbon beneath it.",
      "When a marsh is drained for grazing, the soil dries, oxygen reaches the buried material and decomposition speeds up. Restoration reverses the process by breaching the old sea wall and letting the tide back in, but the rate at which carbon returns has rarely been measured on the same site over several years.",
    ],
  ],
  [
    "Site",
    [
      "The estuary lies behind a shingle spit that shelters it from the largest waves. A clay sea wall built in the nineteenth century enclosed about forty hectares of former marsh, which was grazed by cattle until the wall was breached at two points in a managed realignment scheme.",
      "The pasture used as a comparison sits immediately inland of the new marsh, on the same clay and at a similar elevation. It is still grazed at a low density and has not been flooded by the tide since the wall was built, apart from a short storm surge in the second winter of the study.",
    ],
  ],
  [
    "Method",
    [
      "We sampled twelve cores in the restored marsh and twelve in the pasture each autumn from the first year after the breach. Each core was cut into five-centimetre slices to a depth of half a metre, dried at sixty degrees and weighed before and after combustion.",
      "Loss on ignition gives the organic fraction of each slice. We converted it to organic carbon with a site factor of 0.47, measured on a subset of slices by elemental analysis, and multiplied by dry bulk density to obtain carbon per cubic metre of soil.",
      "Cores were placed on a fixed grid so that the same positions could be revisited. Two cores were lost to erosion in the second winter and were replaced by the nearest stable position on the grid.",
    ],
  ],
  [
    "Results",
    [
      "In the first autumn the two habitats held similar amounts of carbon in the upper half metre, about 92 tonnes per hectare. By the third autumn the restored marsh held 118 tonnes per hectare while the pasture held 89 tonnes, a difference of 29 tonnes.",
      "Almost all of the gain sat in the top fifteen centimetres, where fresh sediment and root material had accumulated. Deeper slices changed little, which suggests that the old drained soil has not yet recovered its former carbon content.",
      "Sediment accretion averaged eleven millimetres a year on the restored platform, close to the figure recorded at a natural marsh further up the estuary. Accretion was fastest near the breach and slowest at the landward edge, where tides arrive less often.",
    ],
  ],
  [
    "Discussion",
    [
      "Three seasons are not enough to describe the long-term trajectory of a restored marsh, and a single estuary cannot stand for every coast. The early gains are nevertheless large enough to matter for regional carbon budgets if they persist.",
      "The main uncertainty is the stability of the new sediment. Storms can strip the upper layers that hold most of the gain, so repeated sampling over at least a decade is needed before the carbon can be counted as stored.",
      "We recommend that restoration schemes record accretion and carbon in the same cores from the first year, so that later surveys can separate genuine burial from material that is only passing through the marsh.",
    ],
  ],
  [
    "Implications for management",
    [
      "Grazing on the landward edge of the new marsh should be kept light, because trampling compacts the soil and slows the colonisation of pioneer plants that trap sediment. Fencing the first twenty metres from the breach for at least five years would protect the area that gains carbon fastest.",
      "Monitoring budgets are usually spent in the first two years after a breach and then stop. Our results suggest the opposite pattern would be more useful: a light survey every year for a decade, with a full survey of every core in the fifth and tenth years.",
      "Finally, carbon claims for restored marsh should be based on measured burial at the site rather than on published averages, which come mostly from mature marshes and may overstate what a young site can achieve.",
    ],
  ],
];

export function twoColumnParagraphs(): string[] {
  return [TWO_COLUMN_ABSTRACT, ...TWO_COLUMN_SECTIONS.flatMap(([, paragraphs]) => paragraphs)];
}

export function twoColumnHtml(): string {
  const css = `
    html { font-family: Georgia, "Times New Roman", serif; font-size: 11pt; line-height: 1.45; color: #111; }
    body { margin: 0; }
    h1 { font-family: Arial, Helvetica, sans-serif; font-size: 19pt; line-height: 1.2; margin: 0 0 3mm; }
    p.byline { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; color: #444; margin: 0 0 4mm; }
    p.abstract { font-style: italic; margin: 0 0 7mm; }
    .cols { column-count: 2; column-gap: 9mm; column-fill: auto; text-align: justify; }
    .cols h3 { font-family: Arial, Helvetica, sans-serif; font-size: 11.5pt; margin: 0 0 2mm; break-after: avoid; }
    .cols p { margin: 0 0 3mm; }
  `;
  const sections = TWO_COLUMN_SECTIONS.map(
    ([heading, paragraphs]) =>
      `<h3>${esc(heading)}</h3>\n${paragraphs.map((p) => `<p>${esc(p)}</p>`).join("\n")}`,
  ).join("\n");
  const body = `
    <h1>${esc(TWO_COLUMN_TITLE)}</h1>
    <p class="byline">Coastal Monitoring Working Group · Field Notes, issue 12 · All places and names are fictional</p>
    <p class="abstract">${esc(TWO_COLUMN_ABSTRACT)}</p>
    <div class="cols">${sections}</div>
  `;
  return htmlDocument(TWO_COLUMN_TITLE, body, css);
}

export const MEMO_PAGE_1 = [
  "Meeting notes, 3 March 2027",
  "The operations committee met to review the spring maintenance plan for the northern depot. Attendance was complete and the minutes of the previous meeting were approved without changes.",
  "The committee agreed to replace the two oldest loading ramps before the end of April. The estimated cost is 18,400 euro, which falls within the approved maintenance budget for the year.",
];

export const MEMO_PAGE_3 = [
  "Actions",
  "The depot manager will obtain two further quotations for the loading ramps by 20 March 2027.",
  "The safety officer will update the ramp inspection checklist and circulate it to all shift leads.",
];

export function emptyPageHtml(): string {
  const css = `
    html { font-family: Georgia, serif; font-size: 11pt; line-height: 1.5; }
    body { margin: 0; }
    section { height: 240mm; overflow: hidden; break-after: page; }
    section:last-child { break-after: auto; }
    h2 { font-family: Arial, sans-serif; font-size: 14pt; }
  `;
  const page = (lines: string[]) =>
    `<section><h2>${esc(lines[0] ?? "")}</h2>${lines
      .slice(1)
      .map((l) => `<p>${esc(l)}</p>`)
      .join("")}</section>`;
  const body = `${page(MEMO_PAGE_1)}<section></section>${page(MEMO_PAGE_3)}`;
  return htmlDocument("Meeting notes", body, css);
}

export const SCANNED_TEXT = [
  "DELIVERY NOTE DN-40917",
  "Delivered to: Northern Depot, Bay 4",
  "Date: 12 February 2027",
  "Items: 24 pallets of packaging film, 6 pallets of corner boards",
  "Received in good condition. Signed for by the shift lead.",
];

/** The page photographed for scanned.pdf; rendered to a JPEG first, then placed in a PDF as an image. */
export function scannedSourceHtml(): string {
  const css = `
    html { font-family: "Courier New", monospace; font-size: 15pt; line-height: 1.7; background: #fbfaf6; }
    body { margin: 0; padding: 70px 80px; }
    h2 { font-size: 20pt; }
  `;
  const body = `<h2>${esc(SCANNED_TEXT[0] ?? "")}</h2>${SCANNED_TEXT.slice(1)
    .map((l) => `<p>${esc(l)}</p>`)
    .join("")}`;
  return htmlDocument("Delivery note", body, css);
}

export function imageOnlyHtml(jpegBase64: string): string {
  const css = `
    @page { size: A4; margin: 0; }
    html, body { margin: 0; padding: 0; }
    img { display: block; width: 210mm; height: 297mm; }
  `;
  return htmlDocument(
    "Scanned page",
    `<img alt="" src="data:image/jpeg;base64,${jpegBase64}">`,
    css,
  );
}
