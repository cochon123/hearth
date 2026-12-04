import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";

// The engine runs alone: `@/` resolves inside this package only (tsconfig.json).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    setupFiles: ["../../vitest.checks.setup.ts"],
    include: ["src/**/*.test.ts"],
    maxWorkers: process.env.CI ? availableParallelism() : Math.max(1, Math.min(4, availableParallelism() - 1)),
    testTimeout: process.env.CI ? 15_000 : 5_000,
  },
});
