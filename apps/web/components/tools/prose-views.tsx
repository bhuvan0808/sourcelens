"use client";

import type { ToolOutput } from "@sourcelens/shared";

import { type CitationProps, CitedParagraph } from "@/components/tools/cited-statements";

type Summary = Extract<ToolOutput, { kind: "summary" }>;
type Writer = Extract<ToolOutput, { kind: "writer" }>;
type Research = Extract<ToolOutput, { kind: "research" }>;

/** Summary: sections with an optional heading, each a paragraph of cited statements. */
export function SummaryView({ output, ...props }: CitationProps & { output: Summary }) {
  return (
    <div className="typeset-answer">
      {output.sections.map((section, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a tool result is fixed once shown and never reordered.
        <section key={index} className="flex flex-col gap-1.5">
          {section.heading ? (
            <h3 className="type-ui font-semibold text-foreground">{section.heading}</h3>
          ) : null}
          <CitedParagraph statements={section.statements} {...props} />
        </section>
      ))}
    </div>
  );
}

/** AI Writer: paragraphs of cited statements. */
export function WriterView({ output, ...props }: CitationProps & { output: Writer }) {
  return (
    <div className="typeset-answer">
      {output.paragraphs.map((paragraph, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a tool result is fixed once shown and never reordered.
        <CitedParagraph key={index} statements={paragraph} {...props} />
      ))}
    </div>
  );
}

/** Research: a title, then sections with headings. */
export function ResearchView({ output, ...props }: CitationProps & { output: Research }) {
  return (
    <div className="typeset-answer">
      <h3 className="type-title text-foreground">{output.title}</h3>
      {output.sections.map((section, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a tool result is fixed once shown and never reordered.
        <section key={index} className="flex flex-col gap-1.5">
          <h4 className="type-ui font-semibold text-foreground">{section.heading}</h4>
          <CitedParagraph statements={section.statements} {...props} />
        </section>
      ))}
    </div>
  );
}
