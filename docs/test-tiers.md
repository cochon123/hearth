# Test tiers

The suite is in two tiers. **`pnpm test` is the everyday tier**: the per-PR gate, and what an agent runs while it works. **`pnpm test:full` is everything**, run before a release and whenever a change touches what a
full-tier test covers. Nothing was deleted: a test moved out of the everyday run is run by `test:full`, and the list of what moved is one file, `vitest.tiers.mts`, one line to a file (or a glob), so moving a test between the
tiers is a one-line change. `vitest.tiers.test.ts` (an everyday test) holds the list and this document to each other: a listed file that does not exist, a file listed twice, or a moved file missing from the table below fails it.

## How to use them

| | command | what it runs |
|---|---|---|
| per PR, and while working | `pnpm test` | everyday tier (the full tier's list left out, and every `*.performance.test.ts`) |
| before a release, or when a change touches what a full-tier test covers | `pnpm test:full` | everything in parallel, then the timing tests alone, one file at a time |
| which tests does my change affect? | `pnpm test:full related <file> [<file> ...]` | the tests of **either** tier that import those files (the full tier's too, which `pnpm test` would skip) |
| the same, for everything changed since the last commit | `pnpm test:full --changed` | |
| one file, whichever tier | `HEARTH_TEST_TIER=full pnpm exec vitest run <file>` | |

All of them go through `hearth-heavy`, with `HEARTH_STATE_DIR=$(mktemp -d)` (docs/rebuild/AGENT-RULES.md).

## What was done to make runs faster

1. **The tiers** (this document). The everyday tier is 450 files and 3,606 tests; the full suite is 512 files (then 10 timing files in their own stage) and 4,323 tests. The full tier is the 62 files listed below: two fuzzers and a
   replay that were most of the wall time (`packages/compiler/src/random.test.ts` 742 s and `tools/bench/invalidation-replay.test.ts` 964 s in the baseline, which alone are 54% of the file time), the readiness ledger's sweeps over
   many houses, the old-shape against new-shape comparisons, the benchmark harness, and the long tests of a reader. Two of the 59 are new files: the random-edit sweeps of `scene.test.ts` (105 s) and `quantities.test.ts` (82 s) were
   split out of them, so those readers keep their cheap everyday tests (3 s each).
2. **The timing tests are their own stage.** Tests that assert a wall-clock time pass alone and fail when anything else is running (they did, on 2026-11-20, only because other runs were going). They are a vitest project of their own
   (`performance`), left out of `pnpm test` altogether, and `pnpm test:full` runs them last, one file at a time, with nothing else of its own running. Four assertions of a time that sat inside an otherwise ordinary file were moved out
   into a `*.performance.test.ts` next to it (`explore-view`, `script`, `preview`, `serve.daemon`), and the yardstick's readiness test is in it too (see below); what those tests check besides the time stayed where it was. The draw and triangle budgets
   (`src/explore/render/budgets.test.ts`) are counts, not times: they stay in the everyday tier.
3. **The slow replay is cheaper, with the same coverage.** `tools/bench/invalidation-replay.test.ts` compiled every document twice (as the "after" of one transaction and again as the "before" of the next); it now compiles each once and
   keeps the last two. The same 3,098 transactions are compared with the same assertions. Alone it took 847 s (limit 900 s) and now takes 588 s (load 10 at the start, 5 at the end), and its limit is 40 minutes.
4. **Workers.** A run takes six workers, half of this machine's 12 cores (`HEARTH_TEST_WORKERS` changes it; CI takes every core). `hearth-heavy` lets three heavy commands run at once, so three test runs together are eighteen workers on
   twelve cores, and a test file spends part of its time loading and not computing. The old setting was four.
5. **A transform cache on disk** (`fsModuleCache`, `node_modules/.vitest-cache`, emptied by a reinstall). A single file's run is a third faster (`names.test.ts` 6.9 s to 4.7 s, `HeaderLevels.test.tsx` 11.5 s to 8.7 s), which is the loop of
   an agent that runs the tests of what it changed. A whole run does not get cheaper: its total CPU stayed at 1,208 s cold against 1,219 s warm, because a whole run transforms each module once and the CPU is in the tests.
6. **Timeouts that are a stall, not a failure.** The default test timeout is 15 s everywhere (it was 5 s locally), and the studio's screens wait up to 15 s for something to appear (`findBy...`, `waitFor`: it was 1 s). A wait ends the
   moment the thing is there, so it costs a passing test nothing; with three runs on the machine, a one-second wait failed `AppShell.keyboard.test.tsx` and a 5 s limit failed six files in one run, none of them for a reason that was theirs.

## Measured

Through `hearth-heavy`, on the 12-core, 30 GB laptop, **with other agents' jobs on it most of the time**: the `uptime` load average is written next to every number (it counts the run's own workers, so a run adds about 6 to it). There was one
idle moment (load 1.25 at the start of a full run) and no way to hold it. CPU is user + system seconds of the whole run (`/usr/bin/time`), the figure that does not depend on the load.

| run | files | tests | wall | CPU | load average, start / end |
|---|---:|---:|---:|---:|---|
| **before: the whole suite, 4 workers** (2026-11-20; 306 s with 444 files on 2026-11-15, 850 s a day before) | 494 | 4,164 | 1,061 s | not measured | 8 / 11 |
| **`pnpm test`, the everyday tier, on the exact head** (four runs of it, as the branch changed) | 433 | 3,465 to 3,469 | 198 s, 228 s, 194 s, 207 s | | 8.7 / 9.3, 10.7 / 19.1, 5.1 / 10.5, 7.2 / 10.9 |
| everyday tier, 6 workers, alone (of my own runs) | 433 | 3,465 | 258 s | 1,261 s | 11.1 / 13.1 |
| everyday tier, 4 workers (the old setting), alone | 433 | 3,465 | 278 s | 1,184 s | 13.2 / 12.6 |
| everyday tier, 6 workers, **two runs of mine at once** | 433 | 3,465 | 322 s each (a third run waited for a slot: not counted) | 1,345 s | 9.8 / 14.3 |
| everyday tier, 6 workers, cold cache then warm cache (453 files, before the last moves) | 440 | 3,511 | 253 s, 264 s | 1,312 s, 1,322 s | 10.8 / 11.6, 11.5 / 14.0 |
| **`pnpm test:full`, on the exact head** (parallel stage, then the timing stage alone) | 492 + 10 | 4,163 + 12 | 979 s in all (956 s, then 17 s) | | 11.5 / 11.3 |

The slowest file of the full run is `tools/bench/invalidation-replay.test.ts` (919 s here, 847 s alone before it was made cheaper and 964 s in the baseline), then `packages/compiler/src/random.test.ts` (840 s here, 570 s in another
run, 742 s in the baseline): they run in parallel with everything else, so the full suite is about as long as its slowest file. The files' own times are in the table below.

**The 3-minute target for the everyday tier was missed under load before the cuts below (194 to 228 s at load 5 to 19, 258 s alone of my own runs at load 11 to 13), and is met or nearly met after them (see "The three cuts").**

### The three cuts (the owner chose them from the list this section used to hold; a third tier was declined)

Measured with the **before** tree (main) and the **after** tree (this branch) run one after the other through `hearth-heavy`, six workers, the load average written next to each (it is other agents' jobs: a run adds about 6). CPU is user + system
seconds of the whole run, the steadier figure.

| run | files | tests | wall | CPU | load, start / end |
|---|---:|---:|---:|---:|---|
| before, 1 (a2726c7d) | 437 | 3,488 | 289 s | 1,260 s | 14.3 / 13.0 |
| after, 1 | 437 | 3,484 | 203 s | 799 s | 13.0 / 16.1 |
| before, 2 | 437 | 3,488 | 351 s | 1,330 s | 16.1 / 18.1 |
| after, 2 | 437 | 3,484 | 191 s | 805 s | 18.1 / 14.5 |
| earlier, alone-ish: before | 433 | 3,465 | 264 s | 1,260 s | 8.7 / 13.5 |
| the merged head (e627d993 merged in), after, alone on a quiet machine | 444 | 3,532 | 154 s | 748 s | 2.8 / 12.0 |
| the final head (d46b5186 merged in), after, three of my runs (a machine busy with other agents: load 14 to 16, CPU inflated by it) | 450 | 3,606 | 175 s, 228 s, 463 s | 845 s, 876 s, 2,270 s | 14.8 / 15.9, 14.7 / 14.2, 7.4 / 15.5 |

(The one failure in each "after" run is the tiers test, which compares the table below with the list; it passes once the table is regenerated, as it is in this commit. Test counts differ by four: the real-house sweep moved to the full tier.)
CPU went from about 1,260 to about 800 (-36%) and the wall time from about 290 to about 200 at the same load. The pieces, measured one at a time on the branch's first base:

1. **Cheaper guard tests (cut 1).** The eleven files of 10 to 24 s are now 2 to 10 s each, with the same assertions: most of the cost was opening the full sample house (339 elements, 0.4 s a load) where the question was which house is
   open, its history, its turns, its cache, so they open the small two-storey house (65 elements, 0.06 s), padded to 130 elements where the question is the worker's size threshold (`store.worker`); a house or a drawing set is built once for
   a file where no test changes it (`completion-gate`, `set`); twelve sandboxes for twelve probes are one (`script`); a stop that waits 3 s for a provider that says nothing waits 0.3 s in the test (`stopWaitMs`, default unchanged); the four real
   houses of `new-plan.test.ts` are `new-plan.sweep.test.ts`, in the full tier. file time of the eleven (at the load above): 178 s and 207 s before, 52 s and 52 s after.
2. **Shared workers (cut 3).** The `node` project is `isolate: false`: a file no longer reloads the model and the compiler. Alone it took the everyday tier from 264 s / 1,260 CPU-s to about 185 s / 810 CPU-s. What cannot share a worker is
   found by reading the file (`vitest.isolation.mts`) and runs in `node-alone`, isolated as before: a file that mocks a module, the engine's own tests (written for the empty model slot), a file that picks its own environment (`// @vitest-environment jsdom` on a `.ts` file leaves a `window` on the worker, which made two files fail in a full run), and a file that uses the studio's store (one object per worker; a test that leaves a check running hung the next file's first `loadModel` in a full run). A test's stubbed globals, environment and spies are put back after each test, and the jsdom setup waits for what a file has started loading before the file ends. **Order does not matter, and it was checked by exit code, not only by the failed-test count** (a leak
   shows as an unhandled error that fails the run with every test passing): both tiers are green on the exact head in the order vitest picks, the everyday tier is green with `--sequence.shuffle.files` at seven seeds, the full tier with two, and with `--isolate`
   (every file in a worker of its own) the same tests pass as without it. The shuffled runs found three things that a fixed order hid, all fixed: a test that put a `window` on the global and never took it back (`daemon-token`), a test that checked a house after it
   ended without loading the checks (`agent/e2e`), and a studio file that ended while the studio was still loading its checks (`turn-branch`: 112 teardown errors).
3. **No setup file before every studio test (cut 2).** The `vitest.history.setup.ts` that loaded the model, the checks and the editor's checks (and the in-memory house service) before every file is gone. A studio test imports
   `src/editor/studio-ready.fixtures.ts` (the model on the history, the checks, the plan check, the in-memory house service: 47 files do), the shared node project loads `@hearth/checks` for every file in it (`vitest.node.setup.ts`), and the engine's own tests load
   nothing. Alone, on top of cut 3, it took the tier from about 185 s / 810 CPU-s to 144 s / 640 CPU-s at a load of 3 to 7. **Kept**, with a guard the first version did not have (the review of #192 found that a studio test that never loaded
   the model passed with an empty house: a house the store refuses to open fails nothing by itself, and running each file alone did not show it): the few places that do less, quietly, when a part was not loaded (the store refusing a house,
   the engine's room reader, the ledger's ids, the default house service) say so (`packages/engine/src/core/quiet-fallbacks.ts`), and a test that went through one fails at its end (`vitest.guard.setup.ts`) unless it asks for it
   (`allowQuietFallback`). The guard found 22 files that had gone through one (14 refused a house or built the sample house without the room reader; 7 reached for the real house service; 1 more in the full tier); each imports the fixture now, and a mutant that throws
   where `InspectorPanel` draws an element's inspector fails its test again. The sample house has the app's 339 elements in every file (`src/lib/sample-house.test.ts`; it had 304 without the checks, so files in a shared worker
   saw one house or the other by the order they ran in).
4. **A third tier was declined**, and is not here.

## Failing and flaky

- The everyday tier is green on the exact head (`pnpm test`). The full tier is not shown green on it: a run on a busy machine (load 20 to 39, other agents' jobs) failed 28 tests, 27 of them timeouts (the replay at its 40-minute limit, sweeps at 15 to 60 s) and one a fixed 100 ms wait (fixed, `agent-host.test`), and the timing stage fails the same four tests on main under that load. The nightly run (03:30, on main) is the full tier's gate.
- **The yardstick's "mission number" test was not slow, it was waiting.** It ran the readiness probe through `retakeUntilQuiet`, which waits for a quiet machine (other work under 50% of the CPU, load under 9 on these 12 cores, up to 30
  minutes) and retakes a sample taken under load. On a quiet machine it takes seconds; with other agents on the machine it waited until its 120 s limit, then (with a 20-minute limit) until that. It failed in the baseline run here (123 s), on
  2026-11-20 (twice), and in the first full run on this branch, where the vitest process then waited about 80 minutes for its busy worker before it exited. What it asserts are counts (the shares add up), so `readiness` has an option
  (`quiet: false`) that takes the sample once, at once, and the test passes it: it takes 15 s whatever the machine is doing. It is in the timing stage (`tools/yardstick/readiness.performance.test.mjs`), with the other 9 timing files: 10 files, 12 tests, 16 s.
- `packages/compiler/src/random.test.ts` (and `members`, `objects`, `drawings`) had a 120 s limit per test; three of the fuzz tests went over it in a full run at load 12 to 20. They are correctness checks, not timings: 15 minutes each now.
- `packages/rules/src/words.test.ts` timed out at 5 s in the baseline run under load (load 8 to 16); it passes alone. It is in the full tier, and the 15 s timeout would have held it.
- Six tests failed on the first everyday run with a 5 s timeout and the machine at load 20 (`project-switch`, `textures`, `kept-history`, `AppShell.keyboard`, `boundary`, `tops`): all passed with the 15 s timeout and the screens' 15 s wait, and in four runs since.
- With two runs at once, `registry.test.ts` ("runs every tool against the sample house", one test) went over 15 s: it has its own 60 s limit now.

## What moved, and what still covers it

Times are each file's own, in seconds, in a full run of the suite (under the load described above), and the cover is what stays in the everyday tier. Regenerate with
`node scripts/test-tiers-table.mjs <report.json>` after `pnpm test:full --reporter=json --outputFile=<report.json>`.

<!-- tiers:start -->
| file | time | why it moved | what in the everyday tier still covers the area |
|---|---:|---|---|
| `tools/bench/invalidation-replay.test.ts` | 4282.8 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `packages/compiler/src/random.test.ts` | 3886.7 s | fuzz | packages/compiler/src/incremental.test.ts, compile.test.ts |
| `packages/scene/src/scene.random.test.ts` | 935.2 s | fuzz | packages/scene/src/scene.test.ts (the scene of the slice houses, and one update from a whole compile's keys) |
| `packages/quantities/src/quantities.random.test.ts` | 759.7 s | fuzz | packages/quantities/src/quantities.test.ts (what each product measures, and one update from a whole compile's keys) |
| `packages/rules/src/bearing.test.ts` | 559.3 s | sweep | packages/rules/src/ledger.test.ts |
| `packages/rules/src/unchecked.test.ts` | 495.9 s | sweep | packages/rules/src/ledger.test.ts |
| `packages/model/src/invalidation.test.ts` | 482.5 s | sweep | packages/model/src/incremental.test.ts, packages/compiler/src/incremental.test.ts |
| `packages/rules/src/recheck-fixes.test.ts` | 228.3 s | sweep | packages/rules/src/ledger.test.ts |
| `src/explore/render/navigation.test.ts` | 186.0 s | slow | src/explore/render/controls/step.test.ts, src/explore/render/budgets.test.ts, src/explore/build/architecture.test.ts |
| `packages/language/src/tools.test.ts` | 164.7 s | slow | packages/language/src/script.test.ts, src/agent/tools/registry.test.ts (every tool on the sample house) |
| `src/export/drawings/new-painter.test.ts` | 161.4 s | compare | src/export/drawings/set.test.ts, packages/compiler/src/drawings/sheet.test.ts |
| `packages/rules/src/retired.test.ts` | 159.8 s | sweep | packages/rules/src/ledger.test.ts |
| `packages/compiler/src/drawings/roofplan.test.ts` | 148.0 s | slow | packages/compiler/src/plan.test.ts, roofs.test.ts |
| `packages/compiler/src/drawings/drawings.test.ts` | 124.3 s | slow | packages/compiler/src/drawings/sheet.test.ts, plan.test.ts, src/export/drawings/set.test.ts |
| `packages/compiler/src/floor-boundary.test.ts` | 108.3 s | fuzz | packages/compiler/src/compile.test.ts |
| `src/explore/props/props.test.ts` | 107.7 s | slow | src/explore/props/decor.test.ts, src/explore/build/architecture.test.ts |
| `packages/rules/src/recheck3-fixes.test.ts` | 101.3 s | sweep | packages/rules/src/ledger.test.ts |
| `packages/compiler/src/objects.test.ts` | 92.6 s | fuzz | packages/compiler/src/compile.test.ts, incremental.test.ts |
| `packages/language/src/feedback.test.ts` | 90.4 s | slow | packages/language/src/script.test.ts |
| `packages/model/src/adapter/shadow.test.ts` | 89.6 s | delete | packages/model/src/adapter/live.test.ts, import.test.ts (the history and the importer's losses) |
| `packages/language/src/usual.test.ts` | 87.8 s | slow | packages/language/src/script.test.ts |
| `packages/compiler/src/members.test.ts` | 79.5 s | fuzz | packages/compiler/src/compile.test.ts, incremental.test.ts |
| `packages/rules/src/records.test.ts` | 78.0 s | sweep | packages/rules/src/ledger.test.ts, check-map.test.ts |
| `tools/bench/ledger-frozen.test.ts` | 73.3 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `src/editor/canvas/PlanCanvas.live-preview.test.tsx` | 67.4 s | slow | src/editor/canvas/new-plan.test.ts, PlanCanvas.camera.test.tsx |
| `tools/bench/untouched-credit.test.ts` | 64.1 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `packages/rules/src/review78-fixes.test.ts` | 59.9 s | sweep | packages/rules/src/ledger.test.ts |
| `src/editor/canvas/PlanCanvas.gesture.test.tsx` | 59.6 s | slow | src/editor/canvas/plan-gesture.test.ts, wheel-gesture.test.ts, PlanCanvas.camera.test.tsx |
| `src/editor/canvas/new-plan.sweep.test.ts` | 57.1 s | sweep | src/editor/canvas/new-plan.test.ts (the sample house, and the same house stacked ten high) |
| `packages/rules/src/review-fixes.test.ts` | 56.7 s | sweep | packages/rules/src/ledger.test.ts |
| `packages/rules/src/small-fixes.test.ts` | 53.5 s | sweep | packages/rules/src/ledger.test.ts |
| `packages/bench/src/readiness.test.ts` | 52.9 s | sweep | packages/rules/src/ledger.test.ts (the ledger on the sample house), packages/bench/src/scoreboard.test.ts |
| `src/editor/canvas/PlanCanvas.electrical.test.tsx` | 52.6 s | slow | src/editor/canvas/PlanCanvas.new-plan.test.tsx (the plan canvas on the compiler's plan), new-pick.test.ts |
| `packages/rules/src/recheck78b.test.ts` | 52.5 s | sweep | packages/rules/src/ledger.test.ts |
| `packages/checks/src/finishes-compare.test.ts` | 52.5 s | compare | packages/checks/src/ported*/*.test.ts, structure.test.ts (each check on a small house) |
| `src/editor/canvas/PlanCanvas.heating.test.tsx` | 50.7 s | slow | src/editor/canvas/PlanCanvas.new-plan.test.tsx, new-pick.test.ts |
| `src/editor/canvas/PlanCanvas.plumbing.test.tsx` | 48.3 s | slow | src/editor/canvas/PlanCanvas.new-plan.test.tsx, new-pick.test.ts |
| `src/editor/capture/review-pictures.test.tsx` | 47.6 s | slow | src/editor/canvas/PlanCanvas.new-plan.test.tsx, src/explore/render/budgets.test.ts |
| `packages/model/src/random.test.ts` | 25.8 s | fuzz | packages/model/src/model.test.ts, freeze.test.ts, history.test.ts |
| `src/editor/capture/new-plan-picture.test.ts` | 23.5 s | slow | src/editor/canvas/PlanCanvas.new-plan.test.tsx, packages/compiler/src/drawings/sheet.test.ts |
| `packages/checks/src/ported/validate-circulation.test.ts` | 23.4 s | slow | packages/checks/src/ported/validate-*.test.ts (the other checks of the architecture check), packages/engine/src/systems/sample.test.ts |
| `packages/rules/src/defaults.test.ts` | 22.7 s | sweep | packages/rules/src/ledger.test.ts, measures.test.ts |
| `packages/checks/src/hvac-compare.test.ts` | 21.7 s | compare | packages/checks/src/ported*/*.test.ts, structure.test.ts (each check on a small house) |
| `src/editor/studio-export-snapshot.test.tsx` | 21.0 s | slow | src/export/drawings/set.test.ts |
| `packages/checks/src/structure-compare.test.ts` | 20.9 s | compare | packages/checks/src/ported*/*.test.ts, structure.test.ts (each check on a small house) |
| `packages/words/src/ledger.test.ts` | 20.6 s | sweep | packages/rules/src/ledger.test.ts, src/words/words.golden.test.ts (every ledger line on the real houses) |
| `packages/model/src/fuzz.test.ts` | 20.5 s | fuzz | packages/model/src/model.test.ts, freeze.test.ts |
| `packages/rules/src/energy.test.ts` | 20.1 s | sweep | packages/rules/src/ledger.test.ts, measures.test.ts |
| `src/editor/canvas/new-pick.electrical.test.ts` | 17.3 s | slow | src/editor/canvas/new-pick.test.ts |
| `src/editor/canvas/new-pick.plumbing.test.ts` | 17.1 s | slow | src/editor/canvas/new-pick.test.ts |
| `packages/checks/src/electrical-compare.test.ts` | 16.0 s | compare | packages/checks/src/ported*/*.test.ts, structure.test.ts (each check on a small house) |
| `tools/yardstick/yardstick.test.mjs` | 14.7 s | bench | packages/rules/src/ledger.test.ts (the readiness probe's test is `tools/yardstick/readiness.performance.test.mjs`, in the timing stage) |
| `packages/checks/src/compare.test.ts` | 12.3 s | compare | packages/checks/src/ported*/*.test.ts, structure.test.ts (each check on a small house) |
| `packages/checks/src/routes-compare.test.ts` | 12.1 s | compare | packages/checks/src/ported*/*.test.ts, structure.test.ts (each check on a small house) |
| `packages/checks/src/plumbing-compare.test.ts` | 11.0 s | compare | packages/checks/src/ported*/*.test.ts, structure.test.ts (each check on a small house) |
| `tools/bench/invalidation-edits.test.ts` | 9.4 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/review-163-165.test.ts` | 8.3 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/protected-rooms.test.ts` | 1.1 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/name-credit.test.ts` | 0.9 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/bathroom-rubric.test.ts` | 0.2 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/bearing-refusal.test.ts` | 0.2 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/foundation-frozen.test.ts` | - | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/schedules-frozen.test.ts` | - | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/ledger-identity.test.ts` | 0.1 s | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/quantities-delivery.test.ts` | - | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |
| `tools/bench/quantities-frozen.test.ts` | - | bench | packages/bench/src/*.test.ts (scoreboard, resume, failures), packages/rules/src/ledger.test.ts |

66 files, 14599 s of file time in all.
<!-- tiers:end -->
