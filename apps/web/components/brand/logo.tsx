/**
 * The SourceLens logo, from the brand kit (sourcelens-brand-kit/sourcelens-brand/snippets/Logo.tsx).
 * The SVG geometry and colours are the kit's and must not be edited (BRAND.md "Rules").
 *
 * - `variant`: pick by background. "on-dark" on night and the near-night surfaces (background,
 *   card, popover); "on-light" on white; "mono" anywhere else (it draws in `currentColor`).
 * - `height`: rendered height in px; the width follows (the full logo is 5.41 times as wide as it
 *   is tall). Minimum 24 px for the full logo, 20 px for the mark alone.
 * - `markOnly`: the dot-grid mark without the wordmark, for tight spaces.
 * - Accessible name "SourceLens" by default. Inside a link, the link takes this name: do not add
 *   text next to it, and never retype "SourceLens" beside the mark.
 * - Clear space: keep empty space around it equal to 36% of the mark's height.
 */

export type LogoVariant = "on-dark" | "on-light" | "mono";

export type LogoProps = {
  variant?: LogoVariant;
  /** Rendered height in px. Width follows the aspect ratio. */
  height?: number;
  /** Show only the dot-grid mark, without the wordmark. */
  markOnly?: boolean;
  /** Accessible name. Pass "" only when the logo is decorative next to an equivalent name. */
  title?: string;
  className?: string;
};

const COLORS = {
  "on-dark": { far: "#7D2ED6", near: "#E56A6B", focus: "#FFFFFF", word: "#FFFFFF" },
  "on-light": { far: "#7D2ED6", near: "#E56A6B", focus: "#0E081E", word: "#0E081E" },
  mono: { far: "currentColor", near: "currentColor", focus: "currentColor", word: "currentColor" },
} as const;

/** Width divided by height of the full logo. */
export const LOGO_RATIO = 5.4138;

/** The minimum heights in BRAND.md. */
export const LOGO_MIN_HEIGHT = { full: 24, mark: 20 } as const;

const WORDMARK_PATH =
  "M83.99 49.53Q79.86 49.53 76.93 48.13Q73.99 46.72 71.62 43.91L75.98 39.54Q77.49 41.53 79.48 42.62Q81.46 43.71 84.33 43.71Q86.9 43.71 88.42 42.69Q89.95 41.68 89.95 39.88Q89.95 38.33 89.08 37.36Q88.21 36.39 86.77 35.71Q85.34 35.03 83.62 34.47Q81.9 33.92 80.18 33.19Q78.46 32.46 77.03 31.37Q75.6 30.28 74.72 28.56Q73.85 26.83 73.85 24.22Q73.85 21.11 75.35 18.93Q76.86 16.75 79.48 15.58Q82.09 14.42 85.39 14.42Q88.88 14.42 91.7 15.73Q94.51 17.04 96.3 19.12L91.94 23.49Q90.44 21.84 88.86 21.06Q87.28 20.29 85.3 20.29Q83.02 20.29 81.71 21.16Q80.4 22.03 80.4 23.68Q80.4 25.09 81.27 25.96Q82.14 26.83 83.57 27.47Q85 28.1 86.73 28.68Q88.45 29.26 90.17 29.99Q91.89 30.71 93.32 31.88Q94.75 33.04 95.63 34.86Q96.5 36.68 96.5 39.35Q96.5 44.1 93.15 46.82Q89.81 49.53 83.99 49.53ZM110.86 49.53Q107.31 49.53 104.48 47.91Q101.64 46.28 99.97 43.49Q98.29 40.71 98.29 37.26Q98.29 33.82 99.94 31.08Q101.59 28.34 104.45 26.71Q107.31 25.09 110.81 25.09Q114.4 25.09 117.23 26.71Q120.07 28.34 121.72 31.08Q123.37 33.82 123.37 37.26Q123.37 40.71 121.72 43.49Q120.07 46.28 117.23 47.91Q114.4 49.53 110.86 49.53ZM110.81 43.62Q112.6 43.62 113.98 42.82Q115.37 42.02 116.12 40.58Q116.87 39.15 116.87 37.31Q116.87 35.47 116.09 34.06Q115.32 32.65 113.96 31.85Q112.6 31.05 110.81 31.05Q109.06 31.05 107.7 31.85Q106.34 32.65 105.57 34.06Q104.79 35.47 104.79 37.31Q104.79 39.15 105.57 40.58Q106.34 42.02 107.7 42.82Q109.06 43.62 110.81 43.62ZM136.46 49.53Q133.36 49.53 130.96 48.22Q128.56 46.91 127.2 44.59Q125.84 42.26 125.84 39.2V25.62H132.24V39.06Q132.24 40.51 132.73 41.55Q133.21 42.6 134.18 43.13Q135.15 43.66 136.46 43.66Q138.45 43.66 139.57 42.45Q140.68 41.24 140.68 39.06V25.62H147.04V39.2Q147.04 42.31 145.7 44.63Q144.37 46.96 141.97 48.25Q139.57 49.53 136.46 49.53ZM151.11 49.05V25.62H157.46V27.71Q157.46 27.66 157.51 27.61Q159.6 25.14 163.53 25.14Q165.22 25.14 166.58 25.7Q167.94 26.25 169.06 27.51L165.08 32.07Q164.54 31.49 163.79 31.2Q163.04 30.91 162.07 30.91Q160.03 30.91 158.75 32.19Q157.46 33.48 157.46 36.1V49.05ZM180.74 49.53Q177.15 49.53 174.29 47.93Q171.43 46.33 169.78 43.57Q168.13 40.8 168.13 37.36Q168.13 33.87 169.78 31.1Q171.43 28.34 174.32 26.71Q177.2 25.09 180.74 25.09Q183.51 25.09 185.84 26.11Q188.16 27.13 189.86 29.02L185.79 33.14Q184.87 32.12 183.58 31.59Q182.3 31.05 180.74 31.05Q179 31.05 177.62 31.85Q176.23 32.65 175.43 34.04Q174.63 35.42 174.63 37.31Q174.63 39.15 175.43 40.58Q176.23 42.02 177.62 42.82Q179 43.62 180.74 43.62Q182.34 43.62 183.63 43.06Q184.91 42.5 185.84 41.43L189.96 45.56Q188.16 47.5 185.84 48.51Q183.51 49.53 180.74 49.53ZM203.25 49.53Q199.56 49.53 196.7 47.96Q193.84 46.38 192.17 43.62Q190.49 40.85 190.49 37.31Q190.49 33.82 192.12 31.08Q193.74 28.34 196.55 26.71Q199.37 25.09 202.81 25.09Q206.21 25.09 208.8 26.62Q211.4 28.14 212.87 30.79Q214.35 33.43 214.35 36.78Q214.35 37.41 214.28 38.06Q214.21 38.72 214.01 39.54L196.89 39.59Q197.09 40.32 197.43 40.9Q198.2 42.5 199.71 43.35Q201.21 44.2 203.2 44.2Q204.99 44.2 206.45 43.59Q207.9 42.99 208.97 41.77L212.7 45.51Q211.01 47.5 208.56 48.51Q206.11 49.53 203.25 49.53ZM196.89 34.84 208.24 34.79Q208.05 33.96 207.76 33.29Q207.08 31.88 205.84 31.13Q204.61 30.38 202.81 30.38Q200.92 30.38 199.51 31.22Q198.11 32.07 197.38 33.58Q197.09 34.16 196.89 34.84ZM217.99 49.05V14.95H224.59V43.18H240.2V49.05ZM253.93 49.53Q250.24 49.53 247.38 47.96Q244.52 46.38 242.85 43.62Q241.17 40.85 241.17 37.31Q241.17 33.82 242.8 31.08Q244.42 28.34 247.24 26.71Q250.05 25.09 253.49 25.09Q256.89 25.09 259.48 26.62Q262.08 28.14 263.56 30.79Q265.04 33.43 265.04 36.78Q265.04 37.41 264.96 38.06Q264.89 38.72 264.7 39.54L247.58 39.59Q247.77 40.32 248.11 40.9Q248.89 42.5 250.39 43.35Q251.89 44.2 253.88 44.2Q255.68 44.2 257.13 43.59Q258.59 42.99 259.65 41.77L263.39 45.51Q261.69 47.5 259.24 48.51Q256.79 49.53 253.93 49.53ZM247.58 34.84 258.93 34.79Q258.73 33.96 258.44 33.29Q257.76 31.88 256.52 31.13Q255.29 30.38 253.49 30.38Q251.6 30.38 250.2 31.22Q248.79 32.07 248.06 33.58Q247.77 34.16 247.58 34.84ZM283.76 49.05V35.61Q283.76 33.53 282.45 32.22Q281.14 30.91 279.05 30.91Q277.69 30.91 276.63 31.49Q275.56 32.07 274.95 33.14Q274.35 34.21 274.35 35.61V49.05H268V25.62H274.35V27.8Q275.22 26.93 276.39 26.3Q278.47 25.14 281.14 25.14Q283.71 25.14 285.75 26.42Q287.78 27.71 288.95 29.77Q290.11 31.83 290.11 34.21V49.05ZM302.33 49.58Q300.34 49.58 298.43 49.05Q296.51 48.51 294.91 47.57Q293.31 46.62 292.15 45.26L295.93 41.43Q297.14 42.79 298.74 43.47Q300.34 44.15 302.28 44.15Q303.84 44.15 304.64 43.71Q305.44 43.28 305.44 42.4Q305.44 41.43 304.59 40.9Q303.74 40.37 302.38 40Q301.02 39.64 299.54 39.18Q298.06 38.72 296.71 37.97Q295.35 37.21 294.5 35.88Q293.65 34.55 293.65 32.41Q293.65 30.18 294.74 28.53Q295.83 26.88 297.87 25.96Q299.91 25.04 302.67 25.04Q305.58 25.04 307.93 26.06Q310.29 27.08 311.84 29.11L308.01 32.95Q306.94 31.64 305.61 31.05Q304.27 30.47 302.72 30.47Q301.31 30.47 300.56 30.91Q299.81 31.35 299.81 32.12Q299.81 32.99 300.66 33.48Q301.51 33.96 302.87 34.33Q304.22 34.69 305.7 35.15Q307.18 35.61 308.52 36.44Q309.85 37.26 310.7 38.62Q311.55 39.98 311.55 42.11Q311.55 45.56 309.07 47.57Q306.6 49.58 302.33 49.58Z";

export function Logo({
  variant = "on-dark",
  height = 32,
  markOnly = false,
  title = "SourceLens",
  className,
}: LogoProps) {
  const c = COLORS[variant];
  const width = markOnly ? height : Math.round(height * LOGO_RATIO);
  const decorative = title === "";
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={markOnly ? "3 3 58 58" : "3 3 314.00 58"}
      width={width}
      height={height}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : title}
      aria-hidden={decorative ? true : undefined}
      focusable="false"
      className={className}
    >
      {!decorative && <title>{title}</title>}
      <g fill={c.far}>
        <circle cx="12" cy="16" r="5" />
        <circle cx="12" cy="34" r="5" />
        <circle cx="12" cy="52" r="5" />
        <circle cx="30" cy="52" r="5" />
        <circle cx="48" cy="52" r="5" />
      </g>
      <g fill={c.near}>
        <circle cx="30" cy="16" r="5" />
        <circle cx="30" cy="34" r="5" />
        <circle cx="48" cy="34" r="5" />
      </g>
      <circle cx="48" cy="16" r="9" fill={c.focus} />
      {!markOnly && <path fill={c.word} d={WORDMARK_PATH} />}
    </svg>
  );
}

/** The mark alone (the 3 by 3 dot grid). Minimum 20 px. */
export function LogoMark({ height = 24, ...props }: Omit<LogoProps, "markOnly">) {
  return <Logo {...props} height={height} markOnly />;
}

export default Logo;
