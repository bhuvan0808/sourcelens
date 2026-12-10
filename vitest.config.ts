import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests: fast, no network, no database. `npm run test`.
// Web unit tests cover pure modules only (no DOM); "@/" resolves as in apps/web/tsconfig.json.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./apps/web", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: [
      "apps/api/src/**/*.test.ts",
      "apps/web/lib/**/*.test.ts",
      "apps/web/components/**/*.test.ts",
      "packages/shared/src/**/*.test.ts",
      "eval/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.next*/**", "**/*.int.test.ts"],
    env: { NODE_ENV: "test" },
    testTimeout: 20_000,
  },
});
