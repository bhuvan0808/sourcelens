"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";

interface HeaderSlotContextValue {
  target: HTMLElement | null;
  setTarget: (element: HTMLElement | null) => void;
}

const HeaderSlotContext = createContext<HeaderSlotContextValue | null>(null);

/** Wraps the app shell so pages can place content in the top bar. */
export function HeaderSlotProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ target, setTarget }), [target]);
  return <HeaderSlotContext.Provider value={value}>{children}</HeaderSlotContext.Provider>;
}

/** For the top bar: a callback ref for the element that hosts the slot. */
export function useHeaderSlotRef(): (element: HTMLElement | null) => void {
  const context = useContext(HeaderSlotContext);
  if (!context) throw new Error("useHeaderSlotRef needs a HeaderSlotProvider.");
  return context.setTarget;
}

/**
 * Renders its children in the middle of the 56 px top bar, between "New" and the account menu
 * (components/shell/top-bar.tsx). The workspace uses it for the document title, version and scope
 * (DESIGN.md section 7). Keep it to one line; it truncates on narrow screens.
 */
export function HeaderSlot({ children }: { children: ReactNode }) {
  const context = useContext(HeaderSlotContext);
  if (!context?.target) return null;
  return createPortal(children, context.target);
}
