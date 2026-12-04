# Visual bench

Frame times and pictures for the 3D view and the walkthrough, on a chosen renderer. `bench.mjs` starts its own dev server and its own Chrome, measures, and stops both; run it only through `hearth-heavy`, one at a time.

```
hearth-heavy node tools/visual-bench/bench.mjs --gpu nvidia|intel|cpu --house willow|roosevelt|<house.json> --what orbit,walk,shots --check
```

## Before merging visual work: two checks

**1. The budgets (deterministic: run them every time, on any machine, under any load).**
`budgets.json` holds, per house and per mode, what a house may cost to draw: draw calls, triangles, and the lowest resolution scale the CPU path may fall to. They are counts, so they do not move with the machine.
- `pnpm test` includes `src/explore/render/budgets.test.ts`, which builds the sample houses (no browser) and fails when the merged meshes or triangles go over.
- `bench.mjs ... --check` compares a real run (draw calls and triangles the browser counted, the CPU path's scale) and exits non-zero on a breach. A house with no budget, or a number the run did not measure (`--what` must include `walk`), is a failure too, never a skipped row. The roosevelt house is the owner's, in `~/.config/hearth/library/house_9ff2d84327/house.json`; `--house roosevelt` finds it.
- A change that must go over a budget says so in its pull request and moves the budget in `budgets.json` in the same commit, with the new number and why. Budgets are the floor commit's quiet-window figures plus about a tenth.

**2. The timings (by eye, against the floor).**
`budgets.json` → `floor.reference` lists the quiet-window timings of the floor commit (RTX 3050, Intel iGPU, CPU only). Timings are never asserted: they move with the machine and with whatever else is running. Compare a new run to them by eye:
- Run the same command on the floor commit and on your change, **alternating** (before, after, before, after; three times on the CPU path) so a drift in the machine does not pass for a change. For that, keep a second checkout of main and pass it with `--root <that checkout>` for the "before" runs.
- Read the load the bench prints at the start and end of each orbit and walk. Above 2 a run is indicative only (a CPU-only run raises the load itself, because SwiftShader draws on many threads: alternate instead of trusting it).
- Don't claim a speed-up or "no slower" from a run whose load stayed above 2, unless the numbers come from alternated runs.
- For the final numbers, ask for a quiet window: `quiet-window.sh <out> <main checkout>` runs every pair, one at a time, with `uptime` before each.

## Other modes
- `--newExterior 1` draws the 3D view from the new architecture (`packages/scene`, via the compiler); the default is the old renderer, whatever the dev server's own setting, so the budgets measure the same thing on every run.
- `--what shots` pictures of rooms and the entry; `--scene slice --cladding brick-red` the compiler's building through `packages/scene` (dev page `/scene-study`). The page reads `public/dev/scene-<house>.json`; make it with `pnpm exec tsx packages/scene/scripts/dump-building.ts public/dev slice sample:sample <path>/house.json` (a name with a colon is an old house the importer brings in; a path is an old house file, named by its folder).
- `--tryWalk "<expr>;;<expr>"` what-ifs on the walkthrough, each timed split into main thread, wait and GPU; `--try` the same for the 3D view; `--inspect "<js>"` prints a page expression; `--profile 1` a main-thread profile of a walk; `--gaps 1` the first frame after pauses of 0–1500 ms against an unbroken run (the RTX's worst frames are the GPU's clocks ramping after a pause); `--lite 1` forces the CPU path on any machine.
