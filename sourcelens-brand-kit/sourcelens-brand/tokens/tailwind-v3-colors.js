// Tailwind CSS v3 only. For v4 use tailwind-v4-theme.css instead.
//
// 1. Import tokens.css in your global stylesheet (it defines the --sl-* variables).
// 2. Merge this object into tailwind.config.js under theme.extend:
//
//      const sourcelens = require("./sourcelens-brand/tokens/tailwind-v3-colors.js");
//      module.exports = { theme: { extend: sourcelens } };

module.exports = {
  colors: {
    // Fixed brand colours
    brand: {
      night: "#0E081E",
      "deep-indigo": "#2E0E78",
      indigo: "#3507C3",
      violet: "#7D2ED6",
      coral: "#E56A6B",
      gray: "#888B98",
      "violet-light": "#B486E7",
      mist: "#E8D9F8",
    },

    // Role colours: these follow the theme (dark default, light with data-theme="light")
    background: "var(--sl-bg)",
    surface: {
      DEFAULT: "var(--sl-surface)",
      raised: "var(--sl-surface-raised)",
    },
    line: {
      DEFAULT: "var(--sl-border)",
      strong: "var(--sl-border-strong)",
    },
    foreground: "var(--sl-text)",
    soft: "var(--sl-text-soft)",
    muted: "var(--sl-text-muted)",
    primary: {
      DEFAULT: "var(--sl-primary)",
      hover: "var(--sl-primary-hover)",
    },
    "on-primary": "var(--sl-on-primary)",
    accent: {
      DEFAULT: "var(--sl-accent)",
      text: "var(--sl-accent-text)",
    },
    "on-accent": "var(--sl-on-accent)",
    link: "var(--sl-link)",
    ring: "var(--sl-focus-ring)",
  },
  fontFamily: {
    display: ["Outfit", "ui-sans-serif", "system-ui", "sans-serif"],
    sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
  },
  backgroundImage: {
    "glow-gradient": "linear-gradient(135deg, #3507C3 0%, #7D2ED6 55%, #E56A6B 100%)",
  },
};
