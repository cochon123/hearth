/**
 * Which old-house commands the saved bench runs actually make, counted by replaying every saved scenario from its starting house with a tap on the command sink. No model is called.
 *
 *   pnpm tsx tools/bench/command-use.ts [<run-label> ...] [--json out.json]
 *
 * With no label, the runs in tools/bench/shadow-runs.txt (see `replaySet`; `--all-cached` takes every run in ~/.cache/hearth-bench/runs). Several labels hold the same trace again (a re-scored or corrected copy), so the totals count each distinct trace once; the per-run
 * counts are all there. Output: per command type, the commands made, the scenarios that made it, and the runs.
 */
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { HeadlessExecutor } from "@/agent/executor/headless-executor"
import { createToolCatalog } from "@/agent/tools/tool-catalog"
import type { Command } from "@/core/commands/types"
import type { HouseModel } from "@/core/model/types"
import { LANGUAGE_EXTENSION, settleCopy } from "@hearth/language"
import { RUNS_DIR, runDirectory } from "../../packages/bench/src/storage"
import { loadScenarios, savedCalls, startOf } from "./saved-runs"
import type { Scenario } from "./types"

const CATALOG = createToolCatalog([], LANGUAGE_EXTENSION)

export interface Replayed {
  run: string
  scenario: string
  /** Hash of the calls, in order: two saved runs with the same trace are one. */
  trace: string
  start: HouseModel
  /** Each batch the sink received, with the house before it and after. */
  steps: { before: HouseModel; commands: Command[]; after: HouseModel; label: string }[]
  end: HouseModel
}

/** Replay one saved scenario, tapping every batch of commands the executor applies. */
export async function replayScenario(run: string, dir: string, id: string, scenario: Scenario): Promise<Replayed | null> {
  const calls = savedCalls(dir, id)
  if (calls.length === 0) return null
  const start = startOf(dir, id, scenario)
  const executor = new HeadlessExecutor({ model: structuredClone(start), tools: CATALOG })
  const steps: Replayed["steps"] = []
  const original = executor.context.bind(executor)
  executor.context = () => {
    const ctx = original()
    const apply = ctx.apply
    ctx.apply = (commands, label) => {
      const before = executor.model
      const effect = apply(commands, label)
      steps.push({ before, commands: structuredClone(commands), after: executor.model, label })
      return effect
    }
    return ctx
  }
  executor.beginTurn("replay")
  let first = true
  for (const [index, call] of calls.entries()) {
    if (!call.continuation && !first) {
      settleCopy(executor.scope, executor.context())
      executor.endTurn()
      executor.beginTurn(`replay-${index}`)
    }
    first = false
    try {
      await executor.run(call.tool, call.args ?? {})
    } catch {
      // A refused action throws before the house is replaced; the saved run recorded that and carried on.
    }
  }
  settleCopy(executor.scope, executor.context())
  executor.endTurn()
  const trace = createHash("sha1").update(JSON.stringify(calls.map((c) => [c.tool, c.args]))).digest("hex").slice(0, 12)
  return { run, scenario: id, trace, start, steps, end: executor.model }
}

/** Every replayable scenario of the given runs. */
export async function* replayRuns(labels: string[]): AsyncGenerator<Replayed> {
  const scenarios = await loadScenarios()
  for (const run of labels) {
    const dir = runDirectory(run)
    if (!existsSync(dir)) continue
    const ids = readdirSync(dir).filter((f) => f.endsWith(".events.jsonl")).map((f) => f.slice(0, -".events.jsonl".length))
    for (const id of ids) {
      const scenario = scenarios.get(id)
      if (!scenario) continue
      let replayed: Replayed | null = null
      try {
        replayed = await replayScenario(run, dir, id, scenario)
      } catch {
        replayed = null
      }
      if (replayed) yield replayed
    }
  }
}

/**
 * The runs the replays use by default: the labels in `tools/bench/shadow-runs.txt`, one per line, so that "192 distinct traces" is the same 192 as the cache grows. A run named there
 * that this machine does not have is skipped and said so. `--runs <file>` uses another list, `--all-cached` everything in the cache, and labels on the command line win over both.
 */
export function replaySet(args: string[]): { labels: string[]; missing: string[] } {
  const take = (flag: string): string | undefined => {
    const i = args.indexOf(flag)
    return i >= 0 ? args.splice(i, 2)[1] : undefined
  }
  const file = take("--runs") ?? path.join(path.dirname(new URL(import.meta.url).pathname), "shadow-runs.txt")
  const all = args.includes("--all-cached")
  if (all) args.splice(args.indexOf("--all-cached"), 1)
  if (args.length > 0) return { labels: args, missing: [] }
  const labels = all ? allRunLabels() : readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
  const have = labels.filter((l) => existsSync(runDirectory(l)))
  return { labels: have, missing: labels.filter((l) => !have.includes(l)) }
}

export function allRunLabels(): string[] {
  return existsSync(RUNS_DIR) ? readdirSync(RUNS_DIR).filter((f) => existsSync(path.join(RUNS_DIR, f, "run.json")) || readdirSync(path.join(RUNS_DIR, f)).some((x) => x.endsWith(".events.jsonl"))).sort() : []
}

async function main() {
  const args = process.argv.slice(2)
  const jsonAt = args.indexOf("--json")
  const out = jsonAt >= 0 ? args.splice(jsonAt, 2)[1] : undefined
  const { labels, missing } = replaySet(args)
  if (missing.length > 0) console.log(`not in this machine's cache: ${missing.join(", ")}`)
  const byType = new Map<string, { commands: number; scenarios: Set<string>; runs: Set<string> }>()
  const perRun: Record<string, Record<string, number>> = {}
  const seen = new Set<string>()
  let scenariosSeen = 0
  let scenariosDistinct = 0
  for await (const r of replayRuns(labels)) {
    scenariosSeen++
    const distinct = !seen.has(r.trace)
    seen.add(r.trace)
    if (distinct) scenariosDistinct++
    for (const step of r.steps) {
      for (const c of step.commands) {
        perRun[r.run] ??= {}
        perRun[r.run]![c.type] = (perRun[r.run]![c.type] ?? 0) + 1
        if (!distinct) continue
        const row = byType.get(c.type) ?? { commands: 0, scenarios: new Set(), runs: new Set() }
        row.commands++
        row.scenarios.add(`${r.trace}`)
        row.runs.add(r.run)
        byType.set(c.type, row)
      }
    }
  }
  const rows = [...byType.entries()].sort((a, b) => b[1].commands - a[1].commands)
  const total = rows.reduce((n, [, r]) => n + r.commands, 0)
  console.log(`${scenariosSeen} saved scenarios over ${labels.length} runs; ${scenariosDistinct} distinct traces; ${total} commands`)
  for (const [type, r] of rows) console.log(`  ${type.padEnd(30)} ${String(r.commands).padStart(6)}  ${String(r.scenarios.size).padStart(4)} traces`)
  if (out) writeFileSync(out, JSON.stringify({ scenariosSeen, scenariosDistinct, total, byType: rows.map(([type, r]) => ({ type, commands: r.commands, traces: r.scenarios.size, runs: [...r.runs] })), perRun }, null, 2))
}

if (process.argv[1]?.endsWith("command-use.ts")) void main()
