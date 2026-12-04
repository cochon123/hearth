import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";

// The quantities reader runs alone, in node.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    maxWorkers: process.env.CI ? availableParallelism() : Math.max(1, Math.min(4, availableParallelism() - 1)),
    testTimeout: process.env.CI ? 30_000 : 20_000,
  },
});
