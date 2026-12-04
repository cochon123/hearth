# Hearth yardstick

Requires Node 22+, pnpm 10, installed dependencies, and Google Chrome with hardware graphics.

```
pnpm yardstick measure --ref b7d74c0 --label before
pnpm yardstick measure --ref github/main --label after
pnpm yardstick check
pnpm yardstick compare before after
node tools/yardstick/verify-report.mjs ~/.cache/hearth-yardstick/reports/before..after/index.html
```

`measure --ref` creates a detached temporary checkout, installs its pinned dependencies, runs tests, type checking and a production build, measures it using **this checkout's runner and frozen houses**, then removes it. Old commits need not contain yardstick. Without `--ref`, it measures the working tree and records whether it is dirty. A clean commit is cached only when the saved result is clean and its fingerprint matches this tool, the fixture houses and the measuring protocol. A measurement of unsaved work is stored apart and is never returned for a clean commit. `compare` refuses two results whose fingerprints differ. Use `--force` to measure again.

Stopping the tool, including with Ctrl+C, stops every process it started, waits until the whole process group is gone, and then removes the temporary checkout and the lock. If the tool itself is killed, an independent guard removes the checkout and the lock, and the next start clears a lock whose process is already gone.

Outputs stay outside git in `~/.cache/hearth-yardstick/`; `HEARTH_YARDSTICK_DIR` overrides that root. `results/<sha>/` contains `metrics.json`, logs and `shots/`. Labels and unambiguous SHA prefixes work with `compare`. Each report is a self-contained `reports/<A>..<B>/index.html`, with `comparison.json` beside it. No network is needed to read it. A per-commit lock prevents overlapping writes; remove a leftover crash lock only after its process stops. Unavailable measurements retain `null` and a reason.

## Before and after pictures for a single house

For visual checks without a production build, use the same runner for both
installed checkouts. Each invocation acquires and releases the heavy-command lock
and closes its own dev server and Chrome.

```sh
hearth-heavy node tools/yardstick/capture.mjs --root /path/to/before --out /tmp/willow-before
hearth-heavy node tools/yardstick/capture.mjs --root /path/to/after --out /tmp/willow-after
```

The default fixture is Willow. Pass `--house /path/to/house.json` to use another
house and `--views exterior,xray,rooms` to select the views that changed. The runner
saves small JPEGs and a manifest. Interior stills require the intended room and
settled lighting. The manifest records the renderer and fenced frame times at the
interior poses.

## Measurement protocol

- **Sources:** physical code/CSS lines, including tests. TypeScript syntax parsing counts declarations, calls, comparisons and imports without counting comments. State reads, desktop checks and mode checks exclude tests. Packages importing `src` violate the boundary; `src` importing packages is permitted migration progress. Longest sources and sources over 400 lines are listed.
- **Weight:** all production JavaScript (`dist/studio/assets`, or `.next/static/chunks` for revisions built with Next), plus the unique same-origin scripts actually requested on the first production studio visit. Raw and locally recompressed gzip bytes are distinct from HTTP transfer sizes. Total includes deferred features and other routes. Chunk contents are string hints. Unknown build layouts are unavailable.
- **Checks:** the full Vitest suite uses two workers, a fresh isolated `HEARTH_STATE_DIR` and a JSON reporter. Failed suites retain counts and logs, with no successful-suite timing. Type-check/build outcomes and logs are retained.
- **Houses:** frozen JSON from `src/core/samples/two-storey.ts`, `src/core/samples/not-a-square.ts`, and `src/systems/services/fixtures.ts` (`twoStorey`), with fixed timestamps. No personal designs. The engine adapter bundles the measured version's parser and full `ANALYSIS_SYSTEMS` validation, from `src/` or from `packages/engine` after that move. Load includes reading/parsing; checking includes normalization/sorting. Each of those timings is a batch long enough to measure, not a single sub-millisecond call. The check calls the collector directly, because the public validation entry remembers its last result. Explicit blocking flags override error severity. Incompatible engines retain reasons. Lines in `src/` and `packages/` are separate. A package import counts as reaching into the old application only when it resolves there; `@/` that stays inside `packages/engine` does not. `src/` importing a package is migration progress.
- **Browser:** one isolated real-GPU Chrome over CDP and one studio server at a time, on free loopback ports above 5200. Software graphics are refused. GPU/browser/host details are saved. `HEARTH_YARDSTICK_CHROME` overrides the executable. Phone means a 390×844 viewport, not phone hardware/network simulation; desktop is 1440×900.
- **Speed:** opening time is five cold loads of the production server. The browser cache is disabled and storage is cleared. The clock starts on the new document and stops when the plan has ink on screen, reported as the median and the spread between samples. The measuring font is applied only afterwards, for the pictures. Walk frames use one rendering clock, fixed camera steps and a fixed resolution, and count completed renders. JavaScript memory is the median of several samples after a forced collection. Graphics memory is excluded. Development mode is used for pictures and the walkthrough handles, which production does not expose. A timing sample taken while the machine is busy is discarded and taken again.
- **Pictures:** Willow is the fixed house, with fixed day/night, light theme, scale, colour profile and a frozen Geist font (license in `assets/`). Text cursors are hidden and fonts finish loading. Indoor captures require `indoor === 1` and fade `t === 1`, then real exposure-settling time. Explicit benchmark steps keep headless demand rendering awake. Drawing pictures use the measured version's `buildSheetSet`, a fixed issue date and Chrome SVG rendering. Missing views keep reasons.
- **AI:** only saved `~/.cache/hearth-bench/runs/<label>/summary.json` with a matching commit is folded in. The requested label is preferred; other run labels are searched by commit. Cached measurements can pick up a later saved benchmark without rebuilding. Numeric headlines are optional; the original summary is retained. The producer’s known flat headlines use explicit units and directions (including ratio-to-percent conversion); unknown fields inside an explicit headline object use name-based fallback metadata. Mixed-commit runs are refused. No live AI runs.

## Repeat variation and verification

`measure --repeats N` (and `check`, which uses two) runs that many full measurements. Every repetition is used. The published number is their mean, and the uncertainty is a 95% interval around the difference. A change stays unconfirmed until that interval excludes no change. An exact match, such as a line count that did not move, is reported as no change. Processor use, free memory and graphics use are sampled through each timing window. The probe's own processor use is not counted as other work. A sample taken while something else is busy is discarded and taken again. `compare` uses that uncertainty only when both sides were repeated with the same tool, commit and kind of machine. It never treats a missing spread as zero.

A changed pixel differs by more than 16/255 in any RGBA channel. Nothing is resized or aligned to hide movement. Different dimensions are unavailable. Pictures have side-by-side and reveal-slider views; visual change alone is not a quality score. `verify-report.mjs` opens the report in isolated Chrome at both sizes and checks numbers, embedded pictures, slider behaviour and page overflow.

## Extend it

**Metric:** add a probe in `code.mjs` or `browser.mjs`, calling `metric(result, stableId, plainLabel, unit, value, reason, direction)`. Direction is `lower` or `higher`. Nulls need reasons. Catch optional adapter failures locally; record workload changes in metadata. The report discovers new metrics automatically.

**Shot:** add a stable id to `shots` in `browser.mjs`, then `shot(size, id, action)` in the viewport loop. Start from known state, verify the target view, and wait for its settle conditions. Never substitute another view for a missing one. Both viewports, comparison and wobble checks discover it automatically. Remeasure both sides with `--force` after changing fixtures or poses.

Run `node --test tools/yardstick/yardstick.test.mjs`, `pnpm typecheck` and `pnpm lint` after edits.
