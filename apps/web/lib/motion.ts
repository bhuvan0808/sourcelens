/**
 * Motion tokens for `motion/react`, mirroring globals.css (DESIGN.md 7.1). Animate opacity,
 * transform and clip-path only. <MotionConfig reducedMotion="user"> in app/providers.tsx turns
 * movement off for people who ask for less motion.
 */

/** The house curve: cubic-bezier(0.22, 1, 0.36, 1). */
export const EASE = [0.22, 1, 0.36, 1] as const;

/** Seconds. hover 120 ms, small changes 180 ms, the citation sweep 300 ms, 40 ms per line. */
export const DURATION = {
  hover: 0.12,
  small: 0.18,
  sweep: 0.3,
  stagger: 0.04,
} as const;
