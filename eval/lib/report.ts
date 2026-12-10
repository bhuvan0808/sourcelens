// The Markdown report: a gates table, the errors, spend, a per-question table and the spot-check
// sheet. Pure: it formats a RunResults object and nothing else.
import { computeGates, countOutcomes, errorRows, latencyByWriter, scoreQuestion } from "./score.js";
import type { QuestionRecord, RunResults } from "./types.js";

/** One table cell: no pipes, no line breaks, no raw HTML. */
export function cell(text: string): string {
  return text
    .replace(/\r?\n|\r/g, " ")
    .replace(/\|/g, "\\|")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

const STATUS_LABEL = {
  pass: "PASS",
  fail: "FAIL",
  incomplete: "INCOMPLETE",
  not_measured: "NOT MEASURED",
} as const;

const usd = (value: number | null): string => (value === null ? "n/a" : `$${value.toFixed(4)}`);
const secs = (ms: number | null): string => (ms === null ? "" : (ms / 1000).toFixed(2));

function model(record: QuestionRecord, role: "writer" | "judge"): string {
  const ref = record.provenance?.[role];
  return ref ? `${ref.provider}/${ref.model}` : "";
}

function resultCell(record: QuestionRecord): string {
  if (record.outcome === "abstained" && record.terminal?.type === "abstain") {
    return `abstained (${record.terminal.abstention.reason})`;
  }
  if (record.outcome === "error" && record.terminal?.type === "error") {
    return `error (${record.terminal.code})`;
  }
  if (record.outcome === "refused") {
    return `refused (${record.refusal?.status ?? "?"} ${record.refusal?.code ?? "unknown"})`;
  }
  if (record.outcome === "error") return `error (${record.notRunReason ?? "unknown"})`;
  if (record.outcome === "not_run" || record.outcome === "no_terminal") {
    return `${record.outcome} (${record.notRunReason ?? "unknown"})`;
  }
  return record.outcome;
}

function tri(value: boolean | null): string {
  if (value === null) return "";
  return value ? "yes" : "NO";
}

export function renderReport(results: RunResults): string {
  const { records } = results;
  const gates = computeGates(records);
  const outcomes = countOutcomes(records);
  const errors = errorRows(records);
  const lines: string[] = [];
  const push = (...text: string[]) => lines.push(...text);

  push(
    `# SourceLens evaluation, ${results.startedAt}`,
    "",
    `- Target: ${results.target} (${results.api})`,
    `- Golden set: ${results.goldenPath}, ${results.selected} questions selected`,
    `- Started ${results.startedAt}, finished ${results.finishedAt ?? "not finished"}`,
    `- Outcomes: ${outcomes.answered} answered, ${outcomes.abstained} abstained, ${outcomes.error} error, ${outcomes.refused} refused, ${outcomes.no_terminal} without a terminal event, ${outcomes.not_run} not run`,
  );
  if (results.interrupted) push("- **The run was interrupted. The figures below are partial.**");
  push("");

  push(
    "## Gates",
    "",
    "PASS needs every question in the bucket measured and none in violation. INCOMPLETE means no violation was seen, but a question ended in an error or needs a human. Errors never count as passes.",
    "",
    "| Metric | Gate | Measured | Status | Errors | Ids | Note |",
    "|---|---|---|---|---|---|---|",
  );
  for (const g of gates) {
    push(
      `| ${cell(g.metric)} | ${cell(g.gate)} | ${cell(g.value)} | ${STATUS_LABEL[g.status]} | ${g.errors} | ${cell(g.ids.join(", "))} | ${cell(g.note)} |`,
    );
  }
  push(
    "| Human spot check of the shown answers | at least 29 of 30 | not done by this script | NOT MEASURED | 0 |  | Fill in from the spot-check sheet below. |",
    "",
  );

  push("## Errors", "");
  if (errors.length === 0) push("None.", "");
  else {
    push("| Id | Outcome | Why |", "|---|---|---|");
    for (const e of errors) push(`| ${cell(e.id)} | ${e.outcome} | ${cell(e.why)} |`);
    push("");
  }

  const s = results.spend;
  push(
    "## Spend",
    "",
    `- Window: ${s.windowStart} to ${s.windowEnd ?? "not closed"}`,
    `- model_usage, UTC day total before the run: ${usd(s.dayTotalBeforeUsd)}; after: ${usd(s.dayTotalAfterUsd)}`,
    `- model_usage rows created in the window (every caller, including indexing and briefs): ${usd(s.windowTotalUsd)}`,
    `- Rows with a run id of this run's questions: ${usd(s.questionsUsd)}`,
    `- Figure held to the cap at the last check (the larger of the window total and the growth of the day total): ${usd(s.runningTotalUsd)}`,
    `- Cap (--max-usd): ${usd(s.maxUsd)}${s.stoppedByCap ? ". **Asking stopped at the cap.**" : ""}`,
    "",
  );

  push("## Latency by writer model", "");
  const groups = latencyByWriter(records);
  if (groups.length === 0) push("No answered question.", "");
  else {
    push("| Writer | Tier | n | Median s | p95 s | Max s |", "|---|---|---|---|---|---|");
    for (const g of groups) {
      push(
        `| ${cell(g.writer)} | ${g.tier} | ${g.n} | ${secs(g.medianMs)} | ${secs(g.p95Ms)} | ${secs(g.maxMs)} |`,
      );
    }
    push("");
  }

  push(
    "## Users",
    "",
    "| User | Documents | Indexing s | Cleanup | Error |",
    "|---|---|---|---|---|",
  );
  for (const u of results.users) {
    push(
      `| ${u.user} | ${cell(u.documents.map((d) => `${d.docKey} v${d.versionNo}`).join(", "))} | ${secs(u.ingestMs)} | ${u.cleanup} | ${cell(u.error ?? "")} |`,
    );
  }
  push("");

  push(
    "## Questions",
    "",
    "| Id | Category | Document | User | Result | Facts shown | Forbidden shown | Expected page cited | Cited pages | Citations valid | First event s | Answer s | Writer | Judge | Privacy | Cost |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  );
  for (const r of records) {
    const q = scoreQuestion(r);
    const valid =
      r.outcome === "answered"
        ? `${r.citationChecks.filter((c) => c.valid).length}/${r.citations.length}`
        : "";
    push(
      `| ${cell(r.item.id)} | ${r.item.category} | ${cell(r.item.document)}${r.item.versionStep ? ` ${r.item.versionStep}` : ""} | ${r.user ?? ""} | ${cell(resultCell(r))} | ${tri(q.expectedPresent)} | ${cell(q.forbiddenShown.join("; "))} | ${tri(q.expectedPageHit)} | ${q.citedPages.join(", ")} | ${valid} | ${secs(r.timingsMs.firstEvent)} | ${secs(r.timingsMs.terminal)} | ${cell(model(r, "writer"))} | ${cell(model(r, "judge"))} | ${r.provenance?.privacy ?? ""} | ${r.costUsd === null ? "" : usd(r.costUsd)} |`,
    );
  }
  push("");

  push(
    "## Spot-check sheet",
    "",
    "For a human: read each shown sentence against its quotes and mark it supported or not. The quote and page are what the API returned; the validity column says whether the quote equals the stored text at the cited offsets.",
    "",
  );
  let shown = 0;
  for (const r of records) {
    if (r.outcome !== "answered") continue;
    shown += 1;
    push(`### ${r.item.id}`, "", `Question: ${cell(r.item.question)}`, "");
    push(
      "| # | Shown sentence | Citation | Page | Version | Quote | Quote valid | Supported? |",
      "|---|---|---|---|---|---|---|---|",
    );
    r.segments.forEach((segment, i) => {
      segment.citations.forEach((n, j) => {
        const c = r.citations.find((x) => x.n === n);
        const check = r.citationChecks.find((x) => x.n === n);
        push(
          `| ${j === 0 ? i + 1 : ""} | ${j === 0 ? cell(segment.text) : ""} | [${n}] | ${c?.page ?? "missing"} | ${c ? `v${c.versionNo}` : ""} | ${c ? cell(c.quote) : "citation missing from the answer"} | ${check ? (check.valid ? "yes" : "NO") : "not checked"} |  |`,
        );
      });
    });
    push("");
  }
  if (shown === 0) push("No answered question.", "");

  return `${lines.join("\n")}\n`;
}
