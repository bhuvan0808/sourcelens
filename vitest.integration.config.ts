import { defineConfig } from "vitest/config";

// Integration tests against the local Supabase stack (`npx supabase start`), with two real
// accounts. `npm run test:integration`. Files share one database, so they run one at a time.
export default defineConfig({
  test: {
    environment: "node",
    include: ["apps/api/**/*.int.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    setupFiles: ["apps/api/test/setup-integration.ts"],
    env: { NODE_ENV: "test", AI_MOCK: "1" },
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
