import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";

// The model runs alone. `@/` inside the engine's own files resolves to the engine
// (its tsconfig); this package reaches the engine only through src/adapter, as `@hearth/engine/src/...`.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    setupFiles: ["../../vitest.checks.setup.ts"],
    include: ["src/**/*.test.ts"],
    maxWorkers: process.env.CI ? availableParallelism() : Math.max(1, Math.min(4, availableParallelism() - 1)),
    testTimeout: process.env.CI ? 30_000 : 20_000,
  },
});
