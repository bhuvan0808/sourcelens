import { ANSWER_DEADLINE_MS, MAX_RETRIEVAL_ROUNDS } from "@sourcelens/shared";
import { cn } from "cn";
import { CornerDownRightIcon } from "lucide-react";
import { Fragment } from "react";

import { MonoMeta } from "@/components/common/mono-meta";
import { ANSWER_STEPS, type AnswerStepId } from "@/components/marketing/answer-steps";
import { pluralize } from "@/lib/format";

/*
 * The answer workflow as a figure, in plain HTML and CSS: a spine of steps with the three checks
 * filled, the second round as a bracket on the right, and the honest exit after Decide. It reads
 * the same step list as the text beside it. IMPLEMENTATION.md 14.3 asks for the graph as generated
 * from the code; the web app cannot import the API, so this is drawn from a hand-kept copy.
 */

const indexOf = (id: AnswerStepId) => ANSWER_STEPS.findIndex((step) => step.id === id);

const DECIDE = indexOf("decide");
/** Grid row of a step: one row each, plus the exit row inserted after Decide. */
const rowOf = (index: number) => index + 1 + (index > DECIDE ? 1 : 0);
const EXIT_ROW = DECIDE + 2;
/** Round 2 repeats Retrieve to Recheck; Plan is not called again. */
const LOOP_FROM = rowOf(indexOf("retrieve"));
const LOOP_TO = rowOf(indexOf("recheck"));

const names = ANSWER_STEPS.map((step) => step.title.toLowerCase());
const DESCRIPTION = [
  `The answer workflow in order: ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}.`,
  "The code checks, the independent judge and the lifecycle recheck are the three checks.",
  "Retrieve to lifecycle recheck can run a second time, at most once.",
  "After decide, the run can end in “Not found” with the closest passages instead of an answer.",
].join(" ");

export function AnswerFlowDiagram({ className }: { className?: string }) {
  return (
    <figure className={cn("max-w-lg rounded-2xl border border-border bg-card p-5", className)}>
      <div
        role="img"
        aria-label={DESCRIPTION}
        className="relative grid grid-cols-[1.5rem_minmax(0,1fr)_auto_7rem] gap-x-3"
      >
        {/* The spine, from the centre of the first node to the centre of the last. */}
        <span className="absolute top-5 bottom-5 left-3 w-px -translate-x-1/2 bg-border-strong" />

        {ANSWER_STEPS.map((step, index) => (
          <Fragment key={step.id}>
            <span
              style={{ gridRow: rowOf(index) }}
              className="col-start-1 flex h-10 items-center justify-center"
            >
              <span
                className={cn(
                  "relative size-2.5 rounded-full border",
                  step.layer ? "border-primary bg-primary" : "border-border-strong bg-card",
                )}
              />
            </span>
            <span
              style={{ gridRow: rowOf(index) }}
              className="col-start-2 flex h-10 min-w-0 items-center gap-2"
            >
              <span className="type-ui font-medium text-foreground">{step.label}</span>
              {step.layer && (
                <span className="type-meta text-muted-foreground">Layer {step.layer}</span>
              )}
            </span>
            <span
              style={{ gridRow: rowOf(index) }}
              className="col-start-3 flex h-10 items-center type-meta text-muted-foreground"
            >
              {step.kind}
            </span>
          </Fragment>
        ))}

        <span
          style={{ gridRow: EXIT_ROW }}
          className="col-span-2 col-start-2 flex min-h-8 items-start gap-1.5 py-1.5 type-ui-sm text-muted-foreground"
        >
          <CornerDownRightIcon className="mt-0.5 size-3.5 shrink-0" />
          Or “Not found”, with the closest passages
        </span>

        <span style={{ gridRow: `${LOOP_FROM} / ${LOOP_TO + 1}` }} className="relative col-start-4">
          <span className="absolute top-5 bottom-5 left-0 w-3 border-y border-r border-border-strong" />
          <span className="absolute top-5 left-0 size-0 -translate-x-full -translate-y-1/2 border-y-4 border-r-[6px] border-y-transparent border-r-border-strong" />
          <span className="absolute top-1/2 left-5 -translate-y-1/2">
            <span className="block type-label text-muted-foreground">Round 2</span>
            <span className="block type-meta text-muted-foreground">at most once</span>
          </span>
        </span>
      </div>

      <figcaption className="mt-5 border-t border-border pt-3">
        <p className="type-ui-sm text-muted-foreground">
          Code decides which step runs next. The filled dots are the three checks; nothing is shown
          until all three pass.
        </p>
        <MonoMeta
          className="mt-1"
          items={[
            `At most ${pluralize(MAX_RETRIEVAL_ROUNDS, "round")} of searching`,
            `${ANSWER_DEADLINE_MS / 1000} s per question`,
          ]}
        />
      </figcaption>
    </figure>
  );
}
