import { cn } from "cn";
import type { ReactNode } from "react";

import { MonoMeta } from "@/components/common/mono-meta";

export interface StepItem {
  title: string;
  /** Short mono tags beside the title, such as "Code" or "Model · Layer 2". */
  tags?: readonly string[];
  body: ReactNode;
}

/**
 * A numbered sequence set as a ruled list (DESIGN.md 4: rules and numbers, not cards). The
 * two-digit numbers are decoration: the ordered list already gives each step its position.
 */
export function StepList({ steps, className }: { steps: readonly StepItem[]; className?: string }) {
  return (
    <ol className={cn("border-b border-rule", className)}>
      {steps.map((step, index) => (
        <li
          key={step.title}
          className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 border-t border-rule py-5"
        >
          <span aria-hidden="true" className="pt-1.5 type-label text-muted-foreground">
            {String(index + 1).padStart(2, "0")}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="type-reading font-medium text-foreground">{step.title}</h3>
              {step.tags && step.tags.length > 0 && <MonoMeta items={[...step.tags]} />}
            </div>
            <p className="mt-1 max-w-measure type-reading text-muted-foreground">{step.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
