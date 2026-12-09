import { defineConfig } from "vitest/config";

// Unit tests: fast, no network, no database. `npm run test`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["apps/api/src/**/*.test.ts", "packages/shared/src/**/*.test.ts", "eval/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/*.int.test.ts"],
    env: { NODE_ENV: "test" },
    testTimeout: 20_000,
  },
});
