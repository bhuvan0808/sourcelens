// long.pdf: about 150 pages of varied prose and small tables, generated from a seeded
// pseudo-random source so the file is reproducible. Each section is forced onto its own page.
import { esc, htmlDocument, table } from "./html.js";

export const LONG_PAGES = 150;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TOPICS = [
  "Receiving goods",
  "Cold-store monitoring",
  "Forklift safety",
  "Dispatch planning",
  "Returns handling",
  "Stock counts",
  "Fire safety",
  "Visitor access",
  "Preventive maintenance",
  "Damaged goods",
  "Waste and recycling",
  "Shift handover",
  "Contractor management",
  "Loading bay rules",
  "Incident reporting",
  "Pest control",
  "Packaging standards",
  "Vehicle checks",
  "Training records",
  "Energy use",
];

const SUBJECTS = [
  "The shift supervisor",
  "Each warehouse team",
  "The maintenance planner",
  "The site manager",
  "The quality lead",
  "The night crew",
  "The inventory controller",
  "Every contractor on site",
  "The safety officer",
  "The dispatch desk",
];

const VERBS = [
  "records",
  "reviews",
  "confirms",
  "schedules",
  "inspects",
  "reports",
  "approves",
  "updates",
  "checks",
  "reconciles",
];

const OBJECTS = [
  "the forklift inspection log",
  "incoming pallet counts",
  "the cold-store temperature readings",
  "returned stock",
  "the fire door checklist",
  "damaged goods reports",
  "the daily dispatch plan",
  "the spare parts inventory",
  "visitor sign-in records",
  "the loading bay schedule",
];

const MODIFIERS = [
  "before the start of each shift",
  "within two hours of arrival",
  "at the end of every week",
  "whenever a discrepancy exceeds two per cent",
  "on the first Monday of each month",
  "before goods leave the site",
  "after every unplanned stoppage",
  "in the central register",
  "and escalates exceptions to the duty manager",
  "together with the relevant team leader",
];

const CLOSERS = [
  "Records are kept for at least {n} months and are available to auditors on request.",
  "Readings above {t} degrees must be reported to the duty manager within {m} minutes.",
  "Any shortfall of more than {n} units is investigated before the next delivery is accepted.",
  "Exceptions are summarised in the weekly operations report, which is issued every Friday.",
  "The procedure was last reviewed in {month} and remains in force until the next scheduled review.",
  "Staff who have not completed refresher training in the last {n} months may not carry out this task.",
  "Where the register shows a gap of more than {m} minutes, the supervisor adds a short explanation.",
  "Site-specific variations must be approved in writing by the regional operations lead.",
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function pick<T>(rand: () => number, list: readonly T[]): T {
  return list[Math.floor(rand() * list.length)] as T;
}

function sentence(rand: () => number): string {
  return `${pick(rand, SUBJECTS)} ${pick(rand, VERBS)} ${pick(rand, OBJECTS)} ${pick(rand, MODIFIERS)}.`;
}

function closer(rand: () => number): string {
  return pick(rand, CLOSERS)
    .replace("{n}", String(3 + Math.floor(rand() * 34)))
    .replace("{t}", String(2 + Math.floor(rand() * 7)))
    .replace("{m}", String(10 + Math.floor(rand() * 50)))
    .replace("{month}", `${pick(rand, MONTHS)} 2026`);
}

function paragraph(rand: () => number): string {
  const count = 3 + Math.floor(rand() * 3);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) parts.push(sentence(rand));
  parts.push(closer(rand));
  return parts.join(" ");
}

export function longHtml(): string {
  const rand = mulberry32(20261210);
  const sections: string[] = [];
  for (let page = 1; page <= LONG_PAGES; page++) {
    const topic = TOPICS[(page - 1) % TOPICS.length] ?? "Operations";
    const chapter = Math.floor((page - 1) / TOPICS.length) + 1;
    const parts = [`<h2>${chapter}.${((page - 1) % TOPICS.length) + 1} ${esc(topic)}</h2>`];
    const paragraphs = page % 3 === 0 ? 3 : 4;
    for (let i = 0; i < paragraphs; i++) parts.push(`<p>${esc(paragraph(rand))}</p>`);
    if (page % 3 === 0) {
      parts.push(
        table({
          caption: `Table ${page / 3} — ${topic} checks`,
          head: ["Item", "Interval", "Owner", "Record"],
          rows: Array.from({ length: 4 }, () => [
            pick(rand, OBJECTS).replace(/^the /, ""),
            pick(rand, ["Daily", "Weekly", "Monthly", "Each shift", "Quarterly"]),
            pick(rand, SUBJECTS).replace(/^(The|Each|Every) /, ""),
            `Form OPS-${100 + Math.floor(rand() * 900)}`,
          ]),
        }),
      );
    }
    sections.push(`<section>${parts.join("\n")}</section>`);
  }
  const css = `
    html { font-family: Georgia, "Times New Roman", serif; font-size: 10.5pt; line-height: 1.45; color: #111; }
    body { margin: 0; }
    section { break-after: page; }
    section:last-child { break-after: auto; }
    h2 { font-family: Arial, Helvetica, sans-serif; font-size: 13pt; margin: 0 0 3mm; }
    p { margin: 0 0 2.6mm; }
    p.caption { font-family: Arial, Helvetica, sans-serif; font-weight: bold; font-size: 10pt; margin: 4mm 0 2mm; }
    table { border-collapse: collapse; width: 100%; font-size: 9.5pt; }
    th, td { padding: 4px 12px; text-align: left; border-bottom: 0.5pt solid #999; }
    th { font-family: Arial, Helvetica, sans-serif; }
  `;
  return htmlDocument("Operations handbook", sections.join("\n"), css);
}
