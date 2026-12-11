/**
 * Motion tokens for `motion/react` and the Web Animations API, mirroring globals.css (DESIGN.md
 * section 9). Animate opacity and a small translate only. <MotionConfig reducedMotion="user"> in
 * app/providers.tsx turns movement off for people who ask for less motion; code that animates by
 * hand checks `prefers-reduced-motion` itself.
 */

/** The house curve: cubic-bezier(0.22, 1, 0.36, 1). */
export const EASE = [0.22, 1, 0.36, 1] as const;

/** The house curve as a CSS easing, for `element.animate()`. */
export const EASE_CSS = `cubic-bezier(${EASE.join(", ")})`;

/**
 * Seconds. hover 150 ms, small changes 180 ms, the docked sidebar and the content that follows it
 * 200 ms, 40 ms between lines that appear one after another.
 */
export const DURATION = {
  hover: 0.15,
  small: 0.18,
  panel: 0.2,
  stagger: 0.04,
} as const;
