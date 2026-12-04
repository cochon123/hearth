/**
 * The two tiers of the test suite, as one list.
 *
 *  - `pnpm test`: the everyday tier, the per-PR gate. Everything below is left out of it.
 *  - `pnpm test:full`: everything (this list is not read), then the timing tests alone. Run before a release, and whenever a change touches what a line below covers (`pnpm test:full related <file>` says which tests import a file).
 *
 * Moving a file between the tiers is moving one line. Each line is `[path or glob, kind, what in the everyday tier still covers the area]`; `docs/test-tiers.md` shows them with their times
 * (`node scripts/test-tiers-table.mjs`), and `vitest.tiers.test.ts` holds the list and the document to each other.
 *
 * The kinds: `sweep` (a check or a ledger over many houses), `compare` (the old shape against the new), `fuzz` (random edits), `slow` (a reader's long test, over about five seconds), `delete` (covers code the rebuild is about
 * to delete), `bench` (the benchmark harness and the yardstick).
 *
 * Tests that assert a wall-clock time (`*.performance.test.ts`) are not on this list: they are a vitest project of their own (`performance`), left out of the everyday tier as a whole, and run in the full tier one file at a time and
 * alone, because they fail when anything else is running. The draw and triangle budgets (`src/explore/render/budgets.test.ts`) are counts, not times: they stay in the everyday tier.
 */
export type TierKind = "sweep" | "compare" | "fuzz" | "slow" | "delete" | "bench";

export const FULL_ONLY: readonly (readonly [path: string, kind: TierKind, covered: string])[] = [
  // the benchmark harness and the yardstick (`tools/yardstick/**/*.performance.test.mjs` is not here: it is the timing stage's)
  ["tools/bench/**/*.test.ts", "bench", "packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts"],
  ["tools/yardstick/yardstick.test.mjs", "bench", "packages/rules/src/ledger.test.ts (the readiness probe's test is `tools/yardstick/readiness.performance.test.mjs`, in the timing stage)"],
  ["packages/bench/src/readiness.test.ts", "sweep", "packages/rules/src/ledger.test.ts (the ledger on the sample house), packages/bench/src/scoreboard.test.ts"],

  // random edits
  ["packages/compiler/src/random.test.ts", "fuzz", "packages/compiler/src/incremental.test.ts, compile.test.ts"],
  ["packages/model/src/random.test.ts", "fuzz", "packages/model/src/model.test.ts, freeze.test.ts, history.test.ts"],
  ["packages/model/src/fuzz.test.ts", "fuzz", "packages/model/src/model.test.ts, freeze.test.ts"],
  ["packages/model/src/invalidation.test.ts", "sweep", "packages/model/src/incremental.test.ts, packages/compiler/src/incremental.test.ts"],
  ["packages/scene/src/scene.random.test.ts", "fuzz", "packages/scene/src/scene.test.ts (the scene of the slice houses, and one update from a whole compile's keys)"],
  ["packages/quantities/src/quantities.random.test.ts", "fuzz", "packages/quantities/src/quantities.test.ts (what each product measures, and one update from a whole compile's keys)"],
  ["packages/compiler/src/objects.test.ts", "fuzz", "packages/compiler/src/compile.test.ts, incremental.test.ts"],
  ["packages/compiler/src/members.test.ts", "fuzz", "packages/compiler/src/compile.test.ts, incremental.test.ts"],
  ["packages/compiler/src/floor-boundary.test.ts", "fuzz", "packages/compiler/src/compile.test.ts"],

  // the old shape against the new
  ["packages/checks/src/*compare.test.ts", "compare", "packages/checks/src/ported*/*.test.ts, structure.test.ts (each check on a small house)"],
  ["src/export/drawings/new-painter.test.ts", "compare", "src/export/drawings/set.test.ts, packages/compiler/src/drawings/sheet.test.ts"],

  // sweeps of the readiness ledger over the sample houses (its own fast tests, ledger.test.ts, stay)
  ["packages/rules/src/bearing.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/unchecked.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/retired.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/recheck-fixes.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/recheck3-fixes.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/recheck78b.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/review-fixes.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/review78-fixes.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/small-fixes.test.ts", "sweep", "packages/rules/src/ledger.test.ts"],
  ["packages/rules/src/records.test.ts", "sweep", "packages/rules/src/ledger.test.ts, check-map.test.ts"],
  ["packages/words/src/ledger.test.ts", "sweep", "packages/rules/src/ledger.test.ts, src/words/words.golden.test.ts (every ledger line on the real houses)"],
  ["packages/rules/src/defaults.test.ts", "sweep", "packages/rules/src/ledger.test.ts, measures.test.ts"],
  ["packages/rules/src/energy.test.ts", "sweep", "packages/rules/src/ledger.test.ts, measures.test.ts"],

  // the plan's overall size on the real houses of the compiler's test set (the sample house and the same house ten storeys high stay in `new-plan.test.ts`)
  ["src/editor/canvas/new-plan.sweep.test.ts", "sweep", "src/editor/canvas/new-plan.test.ts (the sample house, and the same house stacked ten high)"],

  // long tests of a reader
  ["packages/compiler/src/drawings/roofplan.test.ts", "slow", "packages/compiler/src/plan.test.ts, roofs.test.ts"],
  ["packages/compiler/src/drawings/drawings.test.ts", "slow", "packages/compiler/src/drawings/sheet.test.ts, plan.test.ts, src/export/drawings/set.test.ts"],
  ["packages/language/src/tools.test.ts", "slow", "packages/language/src/script.test.ts, src/agent/tools/registry.test.ts (every tool on the sample house)"],
  ["packages/language/src/usual.test.ts", "slow", "packages/language/src/script.test.ts"],
  ["packages/language/src/feedback.test.ts", "slow", "packages/language/src/script.test.ts"],
  ["src/explore/render/navigation.test.ts", "slow", "src/explore/render/controls/step.test.ts, src/explore/render/budgets.test.ts, src/explore/build/architecture.test.ts"],
  ["src/explore/props/props.test.ts", "slow", "src/explore/props/decor.test.ts, src/explore/build/architecture.test.ts"],
  ["src/editor/canvas/PlanCanvas.live-preview.test.tsx", "slow", "src/editor/canvas/new-plan.test.ts, PlanCanvas.camera.test.tsx"],

  // pictures: a drawn view compared or exported (the plan, the review pictures, the export snapshot)
  ["src/editor/capture/new-plan-picture.test.ts", "slow", "src/editor/canvas/PlanCanvas.new-plan.test.tsx, packages/compiler/src/drawings/sheet.test.ts"],
  ["src/editor/capture/review-pictures.test.tsx", "slow", "src/editor/canvas/PlanCanvas.new-plan.test.tsx, src/explore/render/budgets.test.ts"],
  ["src/editor/studio-export-snapshot.test.tsx", "slow", "src/export/drawings/set.test.ts"],

  // near-duplicates of a test that stays: the trade overlays of the plan, each drawn and picked as the plan is
  ["src/editor/canvas/PlanCanvas.electrical.test.tsx", "slow", "src/editor/canvas/PlanCanvas.new-plan.test.tsx (the plan canvas on the compiler's plan), new-pick.test.ts"],
  ["src/editor/canvas/PlanCanvas.plumbing.test.tsx", "slow", "src/editor/canvas/PlanCanvas.new-plan.test.tsx, new-pick.test.ts"],
  ["src/editor/canvas/PlanCanvas.heating.test.tsx", "slow", "src/editor/canvas/PlanCanvas.new-plan.test.tsx, new-pick.test.ts"],
  ["src/editor/canvas/PlanCanvas.gesture.test.tsx", "slow", "src/editor/canvas/plan-gesture.test.ts, wheel-gesture.test.ts, PlanCanvas.camera.test.tsx"],
  ["src/editor/canvas/new-pick.plumbing.test.ts", "slow", "src/editor/canvas/new-pick.test.ts"],
  ["src/editor/canvas/new-pick.electrical.test.ts", "slow", "src/editor/canvas/new-pick.test.ts"],

  ["packages/checks/src/ported/validate-circulation.test.ts", "slow", "packages/checks/src/ported/validate-*.test.ts (the other checks of the architecture check), packages/engine/src/systems/sample.test.ts"],

  // code the rebuild is about to delete
  ["packages/model/src/adapter/shadow.test.ts", "delete", "packages/model/src/adapter/live.test.ts, import.test.ts (the history and the importer's losses)"],
];
