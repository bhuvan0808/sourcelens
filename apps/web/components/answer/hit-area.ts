/**
 * A text-sized control (a source line, a page number, a details summary) keeps its size in the
 * line; its hit area grows instead, through `::after`: at least 24 px high, 44 px on coarse
 * pointers (DESIGN.md section 6, like the `link` button). Nothing around it moves.
 */
export const HIT_AREA_ROW =
  "relative after:absolute after:inset-x-0 after:top-1/2 after:h-full after:min-h-6 after:-translate-y-1/2 pointer-coarse:after:min-h-11";

/** The same for a control as narrow as one page number: at least 24 by 24 px, 44 by 44 px on coarse pointers. */
export const HIT_AREA_SMALL =
  "relative after:absolute after:top-1/2 after:left-1/2 after:size-full after:min-h-6 after:min-w-6 after:-translate-1/2 pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11";

/**
 * For page numbers that sit side by side ("pp. 3, 9, 12"): the full height, but only 4 px wider on
 * each side, so neighbouring hit areas do not take each other's taps.
 */
export const HIT_AREA_INLINE =
  "relative after:absolute after:-inset-x-1 after:top-1/2 after:h-full after:min-h-6 after:-translate-y-1/2 pointer-coarse:after:min-h-11";
