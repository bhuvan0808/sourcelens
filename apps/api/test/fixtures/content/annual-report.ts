// Sample document "Annual Report 2026 (excerpt)" for an invented retailer: about ten pages with
// financial tables (the balance sheet starts at the foot of page 6, with only its header row and
// first label there, and continues on page 7, where Chromium repeats the header), two-column
// narrative sections, a risk section and a governance section with a table of wrapped cells. Every figure is fictional but internally
// consistent (totals add up, margins match, the cash flow statement reconciles to the balance
// sheet). People appear only by role.
import { BASE_CSS, esc, htmlDocument, table } from "./html.js";

const CHAIR = [
  "2026 was a year of steady progress for Fernhollow. Revenue grew by 6.3% to £412.6 million and operating profit rose by 20.0% to £57.0 million, helped by stronger full-price sales and lower freight costs. The Board is recommending a final dividend of 8.4 pence per share, which brings the total for the year to 12.6 pence, an increase of 12.5%.",
  "Our strategy remains simple: design durable outdoor clothing, footwear and equipment, sell it through our own stores and website, and repair what we sell so that it lasts longer. This year we opened seven stores, taking the estate to 128, and our repair service handled more than 41,000 items, up from 29,000 in 2025.",
  "Customers continued to choose quality over quantity. Average selling prices rose by 3.1% while the share of items returned for a refund fell for the second year running. We believe this reflects both better product design and the confidence that comes from our lifetime repair promise.",
  "The Board spent much of the year on succession planning and on a review of our climate targets. We have committed to reduce emissions from our own operations by 60% by 2030 against a 2022 baseline, and we will report progress against that target every year.",
  "Our colleagues made these results possible. On behalf of the Board, I thank everyone at Fernhollow for their hard work, and our shareholders for their continued support.",
  "Trading in the first weeks of 2027 has been in line with our expectations. We enter the new year with a strong balance sheet, net debt of £10.5 million excluding leases, and a clear plan for growth.",
];

const CEO = [
  "We delivered a strong performance in 2026 against a mixed consumer backdrop. Full-price sell-through improved in every season, and online sales grew by 11.8% to account for 31% of group revenue.",
  "Footwear revenue rose by 6.2% to £158.3 million, led by our waterproof walking range. Apparel grew by 5.2% to £171.9 million. Equipment was our fastest-growing segment, with revenue up 8.9% to £82.4 million as tents and cooking kit benefited from a dry summer.",
  "Gross margin improved by 1.2 percentage points to 46.3%. Container freight rates fell sharply in the first half, and we bought more of our core lines earlier in the season, which reduced the need for end-of-season discounting.",
  "We opened seven stores in 2026, including our first two sites in Scotland, and closed none. New stores reached their first-year sales targets within an average of nine months. We plan to open between six and eight stores in 2027.",
  "Our two repair workshops handled 41,200 repairs during the year. Each repair keeps a product in use and brings the customer back into a store: customers who used the service spent 23% more with us over the following year than customers who did not.",
  "Inventory at the year end was £118.2 million, up 7.7%, reflecting earlier buying of core lines for the 2027 spring season. Stock older than twelve months fell to 4.1% of the total, from 5.6% a year earlier.",
  "Our priorities for 2027 are to grow online sales, to extend the repair service to every store, and to complete the move to our new distribution centre in the second half of the year.",
];

const CHANNELS = [
  "Stores remain the heart of the business, accounting for 64% of revenue. Like-for-like store sales grew by 4.0%, with the strongest growth in towns close to national parks, where our staff run free route-planning sessions at weekends.",
  "Online revenue grew by 11.8% to £127.9 million. Click-and-collect orders, which bring customers into a store, made up 38% of online orders, and the rate of returns on online orders fell from 14.6% to 12.9% after we added fit guidance to every footwear page.",
];

const SUSTAINABILITY = [
  "Our largest environmental impact is in the materials we buy. In 2026, 58% of the fabric in our apparel ranges was recycled or certified lower-impact, up from 44% in 2025. We aim to reach 80% by 2028.",
  "Emissions from our own operations fell by 21% against the 2022 baseline, helped by renewable electricity contracts that now cover 92% of our stores. We expect the new distribution centre, which has solar panels across its roof, to reduce these emissions further from 2028.",
  "We published our first full estimate of emissions in our supply chain this year. Purchased goods and freight account for 87% of the total, which is why our sourcing teams now agree emissions targets with our ten largest factories.",
  "The repair service is central to our approach. Each repaired jacket or pair of boots avoids the emissions of making a replacement, and in 2026 we repaired 41,200 items, more than double the 18,900 repaired in 2024.",
  "Colleague turnover in stores fell to 24% from 31%, and 46% of store managers appointed during the year were promoted from within the business.",
];

const FINANCIAL_REVIEW = [
  "Group revenue increased by 6.3% to £412.6 million (2025: £388.1 million). Like-for-like sales, which exclude stores opened or closed in the last twelve months, grew by 4.0%.",
  "Operating profit increased by 20.0% to £57.0 million (2025: £47.5 million), and the operating margin rose from 12.2% to 13.8%. Distribution costs rose by 5.7%, below the rate of sales growth, while administrative expenses increased by 5.1%, mainly because of investment in technology.",
  "Net finance costs fell to £5.5 million (2025: £7.2 million) as we repaid £15.0 million of the revolving credit facility. Profit before tax increased by 27.8% to £51.5 million. The effective tax rate was 24.5% (2025: 24.1%), and basic earnings per share were 31.4 pence (2025: 24.7 pence).",
];

const CASH_FLOW = [
  "Cash generated from operations after tax was £68.7 million. After capital expenditure of £24.6 million, lease payments of £16.8 million, dividends of £14.6 million and the repayment of £15.0 million of borrowings, cash and cash equivalents fell by £2.3 million to £29.5 million.",
  "Net debt excluding lease liabilities fell from £23.2 million to £10.5 million. The group’s revolving credit facility of £120.0 million runs until March 2030, and £80.0 million was undrawn at the year end.",
];

const BALANCE_SHEET = [
  "Net assets rose by £24.8 million to £249.0 million. Inventories increased by £8.5 million as we bought core lines earlier, and borrowings fell by £15.0 million after the repayment described above.",
];

/** Consolidated statement of cash flows: [label, note, 2026, 2025]. Totals reconcile. */
export const CASH_FLOW_ROWS: Array<[string, string, string, string]> = [
  ["Cash flows from operating activities", "", "", ""],
  ["Operating profit", "", "57.0", "47.5"],
  ["Depreciation of property, plant and equipment", "11", "14.1", "13.2"],
  ["Depreciation of right-of-use assets", "12", "15.9", "15.1"],
  ["Amortisation of intangible assets", "10", "1.9", "1.6"],
  ["Share-based payments", "", "1.6", "1.3"],
  ["Increase in inventories", "", "(8.5)", "(6.2)"],
  ["Increase in trade and other receivables", "", "(2.8)", "(1.9)"],
  ["Increase in trade and other payables", "", "5.8", "4.4"],
  ["Increase in provisions", "", "0.5", "0.2"],
  ["Cash generated from operations", "", "85.5", "75.2"],
  ["Net interest paid", "", "(5.5)", "(7.1)"],
  ["Tax paid", "", "(11.3)", "(9.4)"],
  ["Net cash from operating activities", "", "68.7", "58.7"],
  ["Cash flows from investing activities", "", "", ""],
  ["Purchase of property, plant and equipment", "11", "(19.8)", "(17.5)"],
  ["Purchase of intangible assets", "10", "(4.8)", "(4.1)"],
  ["Net cash used in investing activities", "", "(24.6)", "(21.6)"],
  ["Cash flows from financing activities", "", "", ""],
  ["Payment of lease liabilities", "12", "(16.8)", "(16.1)"],
  ["Dividends paid", "8", "(14.6)", "(13.0)"],
  ["Repayment of borrowings", "18", "(15.0)", "(10.0)"],
  ["Net cash used in financing activities", "", "(46.4)", "(39.1)"],
  ["Net decrease in cash and cash equivalents", "", "(2.3)", "(2.0)"],
  ["Cash and cash equivalents at 1 January", "", "31.8", "33.8"],
  ["Cash and cash equivalents at 31 December", "15", "29.5", "31.8"],
];

const GOVERNANCE = [
  "The Board is responsible for the long-term success of the group. It sets strategy, oversees risk and internal control, and holds management to account for performance against the plan agreed each year.",
  "At the year end the Board had seven members: the Chair, the Chief Executive, the Chief Financial Officer and four independent non-executive directors, one of whom is the Senior Independent Director. More than half of the Board, excluding the Chair, is independent.",
  "The Board met eight times during the year, including a two-day strategy session at the new distribution centre. Every director attended all scheduled meetings except one independent director, who missed a single meeting because of a long-standing prior commitment.",
  "The Audit Committee met four times. It reviewed the half-year and annual results, the valuation of inventory and the assumptions behind the impairment test for goodwill, and it oversaw the tender for the external audit, which will be decided in 2027.",
  "The Remuneration Committee met three times. It approved annual bonuses of 62% of the maximum for the executive directors, reflecting profit before tax ahead of target and progress on the sustainability measures shown in Table 3.",
  "The Board reviewed its own effectiveness through an internal evaluation led by the Senior Independent Director. The evaluation found that the Board works well, and recommended more time on technology risk and on succession below Board level.",
];

const RISKS: Array<[string, string]> = [
  [
    "Consumer demand.",
    "Spending on outdoor products is discretionary and falls when household budgets are under pressure. We reduce this risk by keeping a broad range of price points, by limiting the share of seasonal fashion lines in our ranges, and by planning stock in smaller, more frequent orders.",
  ],
  [
    "Supply chain disruption.",
    "Most of our products are made by partner factories in Asia and Europe, and delays at sea or at ports can leave stores without key lines. We hold safety stock of our core products, spread production across at least two factories for each major line, and book freight capacity early for peak seasons.",
  ],
  [
    "Weather.",
    "A wet summer or a mild winter can shift demand between our ranges at short notice. Our buying teams review sales by category every week and can move stock between stores within two days.",
  ],
  [
    "Information security.",
    "A cyber attack could disrupt our stores and website or expose customer data. We test our systems with independent specialists twice a year, train every colleague each year, and keep offline backups of critical systems.",
  ],
  [
    "Climate transition.",
    "Changes in regulation and customer expectations may raise our costs or reduce demand for some materials. We are moving our ranges to recycled and lower-impact fabrics and publish our emissions every year.",
  ],
];

const OUTLOOK = [
  "We expect revenue growth in 2027 to be similar to 2026, with operating margin broadly stable as savings from the new distribution centre offset higher wage costs in the second half.",
  "Capital expenditure is expected to be between £28 million and £32 million, including the fit-out of the new distribution centre and six to eight new stores. The Board expects to continue its progressive dividend policy.",
];

function paragraphs(list: string[]): string {
  return list.map((p) => `<p>${esc(p)}</p>`).join("\n");
}

export function annualReportHtml(): string {
  const parts: string[] = [];
  parts.push("<h1>Fernhollow Outdoor Group plc</h1>");
  parts.push('<p class="subtitle">Annual Report and Accounts 2026 — excerpt</p>');
  parts.push(
    '<p class="meta">Sample document: Fernhollow is a fictional company. All names, figures and events are invented for demonstration.</p>',
  );
  parts.push(
    "<p>Fernhollow designs and sells outdoor clothing, footwear and equipment through 128 stores in Great Britain and Ireland and through its website. This excerpt contains the strategic report, the primary financial statements and the five-year summary.</p>",
  );
  parts.push("<h2>Financial highlights</h2>");
  parts.push(
    table({
      caption: "Table 1 — Financial highlights for the year ended 31 December 2026",
      head: ["Measure", "2026", "2025", "Change"],
      rows: [
        ["Revenue", "£412.6m", "£388.1m", "+6.3%"],
        ["Gross margin", "46.3%", "45.1%", "+1.2 pts"],
        ["Operating profit", "£57.0m", "£47.5m", "+20.0%"],
        ["Profit before tax", "£51.5m", "£40.3m", "+27.8%"],
        ["Basic earnings per share", "31.4p", "24.7p", "+27.1%"],
        ["Total dividend per share", "12.6p", "11.2p", "+12.5%"],
        ["Net debt (excluding leases)", "£10.5m", "£23.2m", "−£12.7m"],
        ["Stores at year end", "128", "121", "+7"],
      ],
      numeric: [1, 2, 3],
    }),
  );
  parts.push('<h2 class="page-break">Chair’s statement</h2>');
  parts.push(`<div class="cols">${paragraphs(CHAIR)}</div>`);
  parts.push("<h2>Chief Executive’s review</h2>");
  parts.push(`<div class="cols">${paragraphs(CEO)}</div>`);
  parts.push("<h3>Stores and online</h3>");
  parts.push(paragraphs(CHANNELS));
  parts.push(
    table({
      caption: "Table 2 — Revenue by channel (£m)",
      head: ["Channel", "2026", "2025", "Change"],
      rows: [
        ["Stores", "262.4", "252.2", "+4.0%"],
        ["Online", "127.9", "114.4", "+11.8%"],
        ["Wholesale", "22.3", "21.5", "+3.7%"],
        ["Total", "412.6", "388.1", "+6.3%"],
      ],
      numeric: [1, 2, 3],
      strong: [3],
    }),
  );
  parts.push('<h2 class="page-break">Sustainability</h2>');
  parts.push(`<div class="cols">${paragraphs(SUSTAINABILITY)}</div>`);
  parts.push(
    table({
      caption: "Table 3 — Sustainability measures",
      head: ["Measure", "2026", "2025", "Target"],
      rows: [
        ["Recycled or lower-impact fabric (%)", "58", "44", "80 by 2028"],
        ["Own-operations emissions against 2022 (%)", "−21", "−12", "−60 by 2030"],
        ["Renewable electricity in stores (%)", "92", "78", "100 by 2027"],
        ["Items repaired", "41,200", "29,000", "60,000 by 2028"],
      ],
      numeric: [1, 2],
    }),
  );
  parts.push('<h2 class="page-break">Financial review</h2>');
  parts.push(paragraphs(FINANCIAL_REVIEW));
  parts.push(
    table({
      caption: "Table 4 — Consolidated income statement for the year ended 31 December 2026",
      head: ["", "Note", "2026 £m", "2025 £m"],
      rows: [
        ["Revenue", "3", "412.6", "388.1"],
        ["Cost of sales", "", "(221.4)", "(212.9)"],
        ["Gross profit", "", "191.2", "175.2"],
        ["Distribution costs", "", "(64.8)", "(61.3)"],
        ["Administrative expenses", "", "(71.5)", "(68.0)"],
        ["Other operating income", "4", "2.1", "1.6"],
        ["Operating profit", "", "57.0", "47.5"],
        ["Finance income", "", "1.4", "0.6"],
        ["Finance costs", "5", "(6.9)", "(7.8)"],
        ["Profit before tax", "", "51.5", "40.3"],
        ["Taxation", "6", "(12.6)", "(9.7)"],
        ["Profit for the year", "", "38.9", "30.6"],
        ["Basic earnings per share (pence)", "7", "31.4", "24.7"],
        ["Diluted earnings per share (pence)", "7", "31.0", "24.4"],
      ],
      numeric: [1, 2, 3],
      strong: [2, 6, 9, 11],
    }),
  );
  parts.push("<h3>Cash flow and net debt</h3>");
  parts.push(paragraphs(CASH_FLOW));
  parts.push(
    table({
      caption: "Table 5 — Consolidated statement of cash flows for the year ended 31 December 2026",
      head: ["", "Note", "2026 £m", "2025 £m"],
      rows: CASH_FLOW_ROWS,
      numeric: [1, 2, 3],
      strong: [0, 10, 13, 14, 17, 18, 22, 23, 25],
    }),
  );
  parts.push("<h3>Balance sheet</h3>");
  parts.push(paragraphs(BALANCE_SHEET));
  parts.push(
    table({
      caption: "Table 6 — Consolidated balance sheet at 31 December 2026",
      head: ["", "Note", "2026 £m", "2025 £m"],
      rows: [
        ["Non-current assets", "", "", ""],
        ["Goodwill", "9", "84.3", "84.3"],
        ["Intangible assets", "10", "22.7", "19.8"],
        ["Property, plant and equipment", "11", "96.4", "91.2"],
        ["Right-of-use assets", "12", "58.9", "63.5"],
        ["Deferred tax assets", "", "4.1", "3.6"],
        ["Total non-current assets", "", "266.4", "262.4"],
        ["Current assets", "", "", ""],
        ["Inventories", "13", "118.2", "109.7"],
        ["Trade and other receivables", "14", "46.9", "44.1"],
        ["Cash and cash equivalents", "15", "29.5", "31.8"],
        ["Total current assets", "", "194.6", "185.6"],
        ["Total assets", "", "461.0", "448.0"],
        ["Current liabilities", "", "", ""],
        ["Trade and other payables", "16", "(88.5)", "(82.7)"],
        ["Lease liabilities", "12", "(14.2)", "(13.6)"],
        ["Current tax liabilities", "", "(5.3)", "(4.4)"],
        ["Provisions", "17", "(3.1)", "(2.8)"],
        ["Total current liabilities", "", "(111.1)", "(103.5)"],
        ["Non-current liabilities", "", "", ""],
        ["Borrowings", "18", "(40.0)", "(55.0)"],
        ["Lease liabilities", "12", "(51.8)", "(57.1)"],
        ["Deferred tax liabilities", "", "(6.7)", "(6.0)"],
        ["Provisions", "17", "(2.4)", "(2.2)"],
        ["Total non-current liabilities", "", "(100.9)", "(120.3)"],
        ["Total liabilities", "", "(212.0)", "(223.8)"],
        ["Net assets", "", "249.0", "224.2"],
        ["Equity", "", "", ""],
        ["Share capital", "19", "6.2", "6.2"],
        ["Share premium", "", "41.8", "41.8"],
        ["Other reserves", "", "3.4", "2.9"],
        ["Retained earnings", "", "197.6", "173.3"],
        ["Total equity", "", "249.0", "224.2"],
      ],
      numeric: [1, 2, 3],
      strong: [0, 6, 7, 11, 12, 13, 18, 19, 24, 25, 26, 27, 32],
    }),
  );
  parts.push('<h2 class="page-break">Segment information</h2>');
  parts.push(
    "<p>The group has three operating segments, based on the product ranges reviewed by the Board. All segments sell through the same stores and website, so assets are not allocated between them.</p>",
  );
  parts.push(
    table({
      caption: "Table 7 — Revenue and operating profit by segment (£m)",
      head: [
        "Segment",
        "Revenue 2026",
        "Revenue 2025",
        "Operating profit 2026",
        "Operating profit 2025",
      ],
      rows: [
        ["Footwear", "158.3", "149.0", "24.1", "20.2"],
        ["Apparel", "171.9", "163.4", "21.8", "18.9"],
        ["Equipment", "82.4", "75.7", "11.1", "8.4"],
        ["Total", "412.6", "388.1", "57.0", "47.5"],
      ],
      numeric: [1, 2, 3, 4],
      strong: [3],
    }),
  );
  parts.push("<h2>Five-year summary</h2>");
  parts.push(
    table({
      caption: "Table 8 — Five-year summary",
      head: ["", "2022", "2023", "2024", "2025", "2026"],
      rows: [
        ["Revenue (£m)", "301.4", "333.9", "362.0", "388.1", "412.6"],
        ["Operating profit (£m)", "31.2", "36.8", "42.3", "47.5", "57.0"],
        ["Operating margin (%)", "10.4", "11.0", "11.7", "12.2", "13.8"],
        ["Basic earnings per share (p)", "15.9", "18.8", "21.6", "24.7", "31.4"],
        ["Dividend per share (p)", "8.4", "9.3", "10.2", "11.2", "12.6"],
        ["Stores at year end", "96", "104", "113", "121", "128"],
      ],
      numeric: [1, 2, 3, 4, 5],
    }),
  );
  parts.push("<h2>Principal risks and uncertainties</h2>");
  parts.push(
    `<div class="cols">${RISKS.map(([title, text]) => `<p><b>${esc(title)}</b> ${esc(text)}</p>`).join("\n")}</div>`,
  );
  parts.push("<h2>Outlook</h2>");
  parts.push(paragraphs(OUTLOOK));
  parts.push('<h2 class="page-break">Corporate governance</h2>');
  parts.push(`<div class="cols">${paragraphs(GOVERNANCE)}</div>`);
  parts.push(
    table({
      caption: "Table 9 — Board and committee attendance in 2026 (meetings attended)",
      head: ["Director", "Board (8)", "Audit Committee (4)", "Remuneration Committee (3)"],
      rows: [
        ["Chair", "8", "–", "3"],
        ["Chief Executive", "8", "–", "–"],
        ["Chief Financial Officer", "8", "–", "–"],
        ["Senior Independent Director", "8", "4", "3"],
        ["Independent director, Audit Committee chair", "8", "4", "–"],
        ["Independent director, Remuneration Committee chair", "7", "–", "3"],
        ["Independent director", "8", "4", "3"],
      ],
      numeric: [1, 2, 3],
    }),
  );
  const css = `${BASE_CSS}
    html { font-size: 11.5pt; line-height: 1.5; }
    p.subtitle { font-family: Arial, Helvetica, sans-serif; font-size: 13pt; color: #333; margin: 0 0 4mm; }
    .cols { column-count: 2; column-gap: 9mm; column-fill: balance; text-align: justify; }
    .cols p { margin: 0 0 3mm; }
  `;
  return htmlDocument(
    "Fernhollow Outdoor Group plc — Annual Report 2026 (excerpt)",
    parts.join("\n"),
    css,
  );
}
