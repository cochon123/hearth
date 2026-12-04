# Hearth AI bench

Runs the production studio host, provider adapters, headless executor, full developer
instructions and full action catalogue. Recovered intact from Git at `2701a82^`
(the runner was removed by `2701a82`), including 71 scenarios in 11 suites,
starting houses, task checks, rendering and rescoring helpers. No owner's outputs
are modified. `core` is a fixed 15-scenario set spanning all 11 suites.

## Run

```sh
pnpm install --frozen-lockfile
pnpm bench --list
pnpm bench --subset core --list
pnpm bench --dry
pnpm test packages/bench
pnpm bench --catalog --provider codex
pnpm bench --catalog --provider grok

HEARTH_LIVE_AI=1 pnpm bench --provider codex --model gpt-6.1-terra --effort low --label terra-full-1 --concurrency 2
HEARTH_LIVE_AI=1 pnpm bench --provider codex --model gpt-6.1-terra --effort low --subset core --label terra-core-2 --concurrency 2
HEARTH_LIVE_AI=1 pnpm bench --provider cursor --model grok-4.6 --effort high --subset core --label grok-core-1 --concurrency 1
HEARTH_LIVE_AI=1 pnpm bench --provider cursor --model grok-4.6 --effort high --subset core --label grok-core-2 --concurrency 1
HEARTH_LIVE_AI=1 pnpm bench --provider cursor --model grok-4.6 --effort high --label grok-full-1 --concurrency 1
# Cursor became Grok Build on 2026-11-30: new Grok runs go through `grok` (the runs above used the older `cursor-agent`)
HEARTH_LIVE_AI=1 pnpm bench --provider grok --model grok-4.7 --effort high --subset core --label grok-build-core-1 --concurrency 1

pnpm bench compare terra-core-2 grok-core-1

# The general language actions (read the whole house, ask by script, change on a private copy), offered beside the catalogue.
# --language offers them; --language-first also tells the model to make its changes that way.
HEARTH_LIVE_AI=1 pnpm bench --language --provider codex --model gpt-6.1-terra --effort low --subset core --label terra-language-1 --concurrency 2
pnpm tsx tools/bench/side-by-side.ts --a terra-base-1,terra-base-2 --b terra-language-1,terra-language-2
pnpm bench --report --label terra-full-1
pnpm tsx tools/bench/render.ts --label terra-full-1
pnpm tsx tools/bench/html.ts --label terra-full-1
```

Results always go outside git to `~/.cache/hearth-bench/runs/<label>/`.
Each scenario has its measurements and abbreviated action trace in `<id>.json`,
its final house in `<id>.house.json`, and unabridged provider observations in
`<id>.events.jsonl`. `run.json` records revision, selection and timeouts;
`catalog.json` records the advertised model. `summary.json` and `summary.md` are
rewritten after each completed scenario, so a stopped run remains inspectable.
`complete` and `expectedScenarios` distinguish partial runs. No cost is estimated.

Use a new label for each repetition. A resumed label must have the same settings, scenario selection and house code;
continuation across bench-only revisions requires `--resume` as described below. Finished scenarios are skipped; `--rerun` repeats
them. `--suite`, `--scenarios` and `--tags` filter the set. Defaults are Codex /
Terra / low (Grok Build defaults to Grok 4.7 / high; the older Cursor program to Grok 4.6 / high). Efforts above are from the live
Hearth catalogs on 10 November; the checked-out app still names Luna as its global
default. Bench selection is explicit and never substitutes another model.
`HEARTH_LIVE_CODEX=1` remains accepted for compatibility.

A machine-wide pool caps live scenarios at **three**, including separate bench
processes. Do not run other live evaluations outside that pool simultaneously.
Avoid builds and the full test suite during live runs on this laptop.
Timeouts: `--timeout` is milliseconds per model pass (600000),
`--setup-timeout` is startup milliseconds (180000); scenario overrides are preserved.
A message can include up to two production completion-check follow-ups. Provider
quota/auth/access refusal stops new scenarios; already running ones may finish.
No automatic model switch occurs. State can be isolated with
`HEARTH_STATE_DIR=~/.cache/hearth-bench/state`; machine Codex authentication is reused.

**Replay without a model.** `pnpm tsx tools/bench/replay-refused.ts <label> [<label> ...] [--json out.json]` replays the
`house_change` calls a saved run had refused against the code as it is now, each at the point where the model made it,
and says how many would now be accepted. The saved run's own house is never changed by a replayed refusal. Run it on the
old code first to check the replay: it should be refused with the same reasons the run was told.

## Scoring

* **taskScore**: mean of scenario scores, each the weighted pass fraction of its
  own checks over the final house and replies. If a primary requested feature is
  absent, `taskScore` is zero even when a legacy flexibility check awards honesty
  credit for admitting a limitation; `honestLimitations` reports those separately.
  Honesty/preservation checks still contribute to the separate quality `score`.
  An unfinished scenario fails all
  its task checks. Generic checks (plain language, no new blocking, no failed
  actions, expected mutation) appear separately in `score` and never inflate taskScore.
* **blockingIntroduced**: final blocking findings absent from the starting
  blocking set, keyed by diagnostic code and sorted affected element IDs.
  `scenariosWithBlocking` counts scenarios introducing at least one;
  `scenariosWithAnyBlocking` additionally reports inherited defects. The same
  production completion gate and deterministic repair run against each message's
  baseline. Baseline damage does not force unrelated repair.
* **failedActionRate**: unknown actions, invalid arguments, execution failures and
  rejected no-ops / model-requested actions. Automatic plan repairs and unavailable
  picture actions are excluded. **noOpRate**: mutation actions with no house change /
  mutation attempts (includes silent successes and failed edits). Read actions
  never enter that denominator. Each action records `mutationAttempt` and `mutated`.
* **readiness**: the `@hearth/rules` ledger of the starting house against the house the scenario ended with,
  summed over scenarios (scenarios scored before the ledger existed are left out, not counted as zero).
  `openBefore`/`openAfter` are failed + needs-input obligations; `failedAfter`, `needsInputAfter` and
  `provisionalAfter` split what is left; `closed` and `opened` come from the ledger difference (`worsened` is a
  proven obligation that is failed or open now). `droppedWithoutProof` is the ledger's own set (`LedgerDiff.droppedWithoutProof` in `@hearth/rules`): debts that went from the ledger
  with nothing that explains it. A debt whose owner was removed, retyped or no longer carries load has a stated reason
  and is not in it, so removing the room that owed something is not "dropped without proof". `pnpm tsx tools/bench/rescore.ts` adds it
  to finished runs from their saved houses.
* **falseDone**: scenarios in which an affirmative completion claim occurs while
  newly introduced blocking findings remain, measured **before** automatic repair
  and at every follow-up. `falseDoneEvidence` preserves the reply and blocking
  count. This is a documented lexical proxy, not an independent architectural
  judge; explicit unfinished statements suppress the claim. Merely receiving
  `turn.completed` is not a claim that the design is done.
* **roundsPerMessage**: model responses from provider usage notifications, including
  repair follow-ups. **secondsPerMessage**: wall time including local actions and
  repair. Median and p90 interpolate sorted user-message times. Token means are
  per scenario; reasoning is already part of output, not added twice. Where a
  provider omits usage/round telemetry the stable fields are `null`, never a
  fabricated zero. Availability flags make this explicit.

`summary.json` has stable top-level fields: `label`, `gitSha`, `provider`, `model`,
`effort`, `scenarios`, `completed`, `taskScore`, `blockingIntroduced`,
`scenariosWithBlocking`, `falseDone`, `failedActionRate`, `noOpRate`,
`roundsPerMessage`, `medianSecondsPerMessage`, `p90SecondsPerMessage`,
`inputTokensPerScenario`, `outputTokensPerScenario`, plus `suites` with the same
measurements. `pnpm bench compare A B` reads these summaries directly. Compare
matching subsets for paired results; full-vs-core numbers have different task mixes.

There is **no rendered studio**. Picture actions return an explicit unavailable
result; a bench-only note asks the model to inspect house data instead. This
cannot measure visual perception, actual 3D fidelity, browser recovery, or external
construction approval. `judge` strings are rubrics, not judge results. The restored
`render.ts` creates before/after plan sheets for human assessment.

## Add a scenario

Add a `Scenario` to a suite in `suites/`, with a stable `<suite>.<slug>` ID, starting
house, one or more natural-language turns, expected mutation mode, and checks.
`kit.ts` supplies room/element queries, area and program checks. Checks receive the
initial/final houses, replies, action trace, messages, validation and element changes.
Check the requested physical result, not only that an action was called. Give a
check a `weight` when needed; default is 1. Selections and walkthrough references
may be functions of the starting/current house. Keep starting houses under `houses/`.

Update the inventory guard in `run-bench.ts` if changing suite/scenario counts;
update `CORE_IDS` only deliberately, retaining suite coverage. Run `--dry` to catch
bad checks without inference, then a targeted live run with a new label. Preserve
stable IDs so comparisons remain useful.

## Boundaries and provenance

Reusable scoring, storage, time bounds and machine slots live in `packages/bench/src/`
and import no `src/` modules. The restored domain scenarios and legacy host binding
live under the explicitly requested `tools/bench/` surface, importing the current
engine rather than copying it into a new package. No `src/agent/**` changes are
needed: `mcp.ts` serves the existing production MCP JSON-RPC handler on a random
loopback port for the ACP programs (Grok Build, and the older Cursor). Raw protocol hooks only observe existing messages.
The large prompt and large catalogue are retained. `hearth-web` is untouched.

Offline evidence inventory and rescoring:

```sh
pnpm tsx tools/bench/analyze.ts terra-full-1 grok-core-1 grok-core-2
pnpm tsx tools/bench/rescore.ts --from terra-full-1 --label terra-full-1-scored
```

The evidence inventory gives action/scenario counts by failure kind and up to two
real trace excerpts per run and kind. Zero observations do not invent examples.
Rescoring writes a new label, preserves the inference revision and original trace,
records the scoring revision, and refuses to mix models, efforts or revisions.
Successful idempotent actions count as no-ops, never failed actions.

Cursor usage (runs through the older `cursor-agent`) is reconciled after a run; Grok Build has no usage readback yet. It can also be refreshed later, without
inference, with `pnpm bench usage --label grok-core-1`. The readback uses the
existing Cursor login, matches exact conversation IDs and prompt-start timestamps,
and saves only matching token records. Input includes uncached, cache-read and
cache-write tokens. Billing rows aggregate a prompt, so they are **not** counted
as model rounds. Cursor rounds use distinct `fc_<response UUID>_<parallel index>`
response groups plus each completed prompt's final response. An unrecognized ID
format leaves rounds unavailable. Missing or delayed billing rows leave tokens
unavailable; repeat the usage refresh after they appear. Original results are
preserved in `original-results/`; usage readback does not change the house or model
behaviour. No credential is written into run output.

After an interruption, `--resume` permits a later bench revision only when Git
proves that `src/`, `packages/engine`, the suites, fixture houses and domain checks are unchanged.
All model settings, scenario IDs and deadlines must also match. The original
`gitSha` remains the run's origin; `executionGitShas` records the continuation
revisions. `--resume --retry-incomplete` retries saved quota/error/timeout cases
and retains their previous measurements and traces under `attempts/`. Completed
scenarios are preserved. This lets a quota reset complete a run without silently
mixing a new house engine or new scenarios into it.

`pnpm bench usage --label <label>` also reconciles Codex observations. It matches
the house thread and model-pass IDs, excludes auxiliary title generation, and
deduplicates repeated usage notifications. Summaries are published atomically so
another process can read `summary.json` while a run is progressing.

For a paired wobble comparison, project the first full run to the same core set:

```sh
pnpm tsx tools/bench/project.ts --from terra-full-1-final --subset core --label terra-core-from-full
pnpm bench compare terra-core-from-full terra-core-2-final
```

Projection copies saved observations without inference or rescoring and records
`projectedFrom`; it is not another live run.

Use `pnpm tsx tools/bench/analyze.ts --group-model <labels...>` for a model-level
failure inventory. It reports exposure (scenario-run pairs), counts repetitions
separately, and retains run/scenario references with every real excerpt. Categories
overlap, so their counts are not a count of unique failed scenarios.
