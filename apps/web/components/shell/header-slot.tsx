"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";

interface HeaderSlotContextValue {
  target: HTMLElement | null;
  setTarget: (element: HTMLElement | null) => void;
}

const HeaderSlotContext = createContext<HeaderSlotContextValue | null>(null);

/** Wraps the (app) layout so pages can place content in the site header. */
export function HeaderSlotProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ target, setTarget }), [target]);
  return <HeaderSlotContext.Provider value={value}>{children}</HeaderSlotContext.Provider>;
}

/** For SiteHeader: a callback ref for the element that hosts the slot. */
export function useHeaderSlotRef(): (element: HTMLElement | null) => void {
  const context = useContext(HeaderSlotContext);
  if (!context) throw new Error("useHeaderSlotRef needs a HeaderSlotProvider.");
  return context.setTarget;
}

/**
 * Renders its children in the middle of the 48 px site header, between the navigation and the
 * account menu. The workspace uses it for the document title, version and scope
 * (DESIGN.md section 4). Keep it to one line; it truncates on narrow screens.
 */
export function HeaderSlot({ children }: { children: ReactNode }) {
  const context = useContext(HeaderSlotContext);
  if (!context?.target) return null;
  return createPortal(children, context.target);
}
