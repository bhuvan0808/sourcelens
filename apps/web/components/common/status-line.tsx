import { cn } from "cn";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  type LucideIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";

export type StatusTone = "verified" | "caution" | "danger" | "neutral";

const TONE: Record<StatusTone, { icon: LucideIcon; text: string }> = {
  verified: { icon: CircleCheckIcon, text: "text-verified" },
  caution: { icon: TriangleAlertIcon, text: "text-caution" },
  danger: { icon: CircleAlertIcon, text: "text-danger" },
  neutral: { icon: InfoIcon, text: "text-muted-foreground" },
};

/**
 * Status as an icon and words, never colour alone (DESIGN.md section 9). For example
 * `<StatusLine tone="caution">2 pages not read</StatusLine>`. Pass `icon` to change the glyph.
 */
export function StatusLine({
  tone,
  children,
  icon,
  as: Element = "p",
  className,
}: {
  tone: StatusTone;
  children: ReactNode;
  icon?: LucideIcon;
  as?: "p" | "span" | "div";
  className?: string;
}) {
  const Icon = icon ?? TONE[tone].icon;
  return (
    <Element className={cn("flex items-start gap-1.5 type-ui-sm", TONE[tone].text, className)}>
      <Icon aria-hidden="true" className="mt-px size-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </Element>
  );
}
