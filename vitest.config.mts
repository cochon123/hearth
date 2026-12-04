import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";
import { FULL_ONLY } from "./vitest.tiers.mts";
import { filesThatRunAlone } from "./vitest.isolation.mts";

// The tier is the whole difference between `pnpm test` (the everyday tier, the per-PR gate) and `pnpm test:full` (everything): see vitest.tiers.ts, where the list is, and docs/test-tiers.md.
const full = process.env.HEARTH_TEST_TIER === "full";
const later = full ? [] : FULL_ONLY.map(([path]) => path);

// The plain node tests share workers (vitest.isolation.mts says why, and which files do not).
const nodeInclude = ["src/**/*.test.ts", "apps/*/server/**/*.test.ts", "packages/*/src/**/*.test.ts", "desktop/**/*.test.ts", "eslint-rules/**/*.test.ts", "scripts/**/*.test.ts", "tools/bench/**/*.test.ts", "tools/yardstick/**/*.test.mjs", "tools/real-app-check/**/*.test.mjs", "vitest.tiers.test.ts"];
const timing = ["src/**/*.performance.test.ts", "packages/*/src/**/*.performance.test.ts", "tools/yardstick/**/*.performance.test.mjs"];
const alone = filesThatRunAlone(nodeInclude, [...timing, ...later]);

// Workers. hearth-heavy lets three heavy commands run at once on this 12-core machine, so a run takes half the cores (six): three runs together are eighteen workers on twelve cores, and each
// run still finishes in about the time it takes alone, because a test file spends part of its time loading and not computing. (Measured in docs/test-tiers.md.) Override with HEARTH_TEST_WORKERS.
const cores = availableParallelism();
const workers = Number(process.env.HEARTH_TEST_WORKERS) || (process.env.CI ? cores : Math.max(1, Math.floor(cores / 2)));

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    maxWorkers: workers,
    // The transformed modules are kept on disk (node_modules/.vitest-cache, so a reinstall empties it) and the next run, and the next process, skips transforming them: a run was spending most of its CPU
    // transforming the same modules. Nothing is cached that a changed file could outdate: the cache is keyed on the file's content.
    fsModuleCache: true,
    // A stall is not a failing test: shared runners stall at random, and so does this machine with three runs on it at once (hearth-heavy). A test that is slow in itself is the tier's business, not the clock's.
    testTimeout: 15_000,
    projects: [
      // The tests that assert a wall-clock time. Left out of the everyday tier whole (nothing in it asserts a time), and in the full tier run alone after everything else, one file at a time:
      // they pass when nothing else is running and fail when something is.
      ...(full
        ? [{
            test: {
              name: "performance",
              environment: "node" as const,
              include: ["src/**/*.performance.test.ts", "packages/*/src/**/*.performance.test.ts", "tools/yardstick/**/*.performance.test.mjs"],
              fileParallelism: false,
              // Vitest treats a single-worker group at order 0 as a default
              // sequential group and defers it until after parallel suites.
              sequence: { groupOrder: 1 },
            },
          }]
        : []),
      {
        test: {
          name: "node",
          environment: "node",
          isolate: false,
          // Files share a worker, so what a test leaves behind is the next file's: a stubbed global (a `window` with a storage and nothing else), a stubbed variable of the environment, a spy on a module.
          // Each is put back after the test that made it, whether or not the test remembers to.
          unstubGlobals: true,
          unstubEnvs: true,
          restoreMocks: true,
          setupFiles: ["./vitest.partners.setup.ts", "./vitest.node.setup.ts", "./vitest.guard.setup.ts"],
          include: nodeInclude,
          exclude: [...timing, ...later, ...alone],
          sequence: { groupOrder: 2 },
        },
      },
      {
        test: {
          name: "node-alone",
          environment: "node",
          setupFiles: ["./vitest.partners.setup.ts", "./vitest.guard.setup.ts"],
          include: alone,
          sequence: { groupOrder: 2 },
        },
      },
      {
        test: {
          name: "jsdom",
          environment: "jsdom",
          setupFiles: ["./vitest.partners.setup.ts", "./vitest.jsdom.setup.ts", "./vitest.guard.setup.ts"],
          include: ["src/**/*.test.tsx"],
          exclude: [...later],
          sequence: { groupOrder: 2 },
        },
      },
    ],
  },
});
