import { cn } from "cn";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";

export interface StepItem {
  title: string;
  /** Short tags beside the title, such as "Code" or "Model", "Layer 2". */
  tags?: readonly string[];
  body: ReactNode;
}

/**
 * A numbered sequence as a timeline: a numbered dot per step on a thin line, the title with its
 * tags, then the text. The numbers are decoration: the ordered list already gives each step its
 * position.
 */
export function StepList({ steps, className }: { steps: readonly StepItem[]; className?: string }) {
  return (
    <ol className={cn("flex flex-col", className)}>
      {steps.map((step, index) => (
        <li
          key={step.title}
          className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 pb-7 before:absolute before:top-9 before:bottom-1 before:left-4 before:w-px before:-translate-x-1/2 before:bg-border last:pb-0 last:before:hidden"
        >
          <span
            aria-hidden="true"
            className="grid size-8 place-items-center rounded-full border border-primary-border bg-primary-soft type-meta font-medium text-foreground"
          >
            {index + 1}
          </span>
          <div className="min-w-0 pt-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="type-ui font-semibold text-foreground">{step.title}</h3>
              {step.tags?.map((tag) => (
                <Badge key={tag} variant="outline">
                  {tag}
                </Badge>
              ))}
            </div>
            <p className="mt-1.5 max-w-measure type-ui text-muted-foreground">{step.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
