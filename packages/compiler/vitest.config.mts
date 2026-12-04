import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";

// The compiler runs alone. It reads the model only through its public exports (`@hearth/model`, `@hearth/model/adapter`).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    maxWorkers: process.env.CI ? availableParallelism() : Math.max(1, Math.min(4, availableParallelism() - 1)),
    testTimeout: process.env.CI ? 30_000 : 20_000,
  },
});
