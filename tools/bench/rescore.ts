/**
 * Re-score finished runs with the current checks, without calling the model.
 * Takes the newest result of each scenario across the given run labels and
 * writes it, re-checked, into one run folder.
 *
 *   pnpm tsx eval/bench/rescore.ts --from dev-questions,dev-scratch --label baseline
 *   pnpm tsx eval/bench/rescore.ts --from "dev-*,smoke" --label baseline
 */
// the ledger reads the compiler's building: loading the checks is what lets a house be checked (an entry point loads them before it builds a ledger)
import "../../packages/checks/src/index";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { claimedDone } from "../../packages/bench/src/scoreboard"
import { readinessOfRun } from "../../packages/bench/src/readiness"
import { execFileSync } from "node:child_process"
import { RUNS_DIR, runDirectory } from "../../packages/bench/src/storage"
import { runAllValidation } from "@/core/registry"
import { SYSTEM_MODULES } from "@/systems/registry"
import { diffModels } from "@/ai/diff"
import { loadStartHouse } from "./houses"
import { housesBeforeTurns } from "./replay"
import { evaluateChecks } from "./runner"
import { loadSuites } from "./run-bench"
import { writeReport, loadResults } from "./report"
import type { HouseModel } from "@/core/model/types"
import type { CheckContext, ScenarioResult } from "./types"

const args = process.argv.slice(2)
const argValue = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const runsDir = RUNS_DIR
const label = argValue("label") ?? "baseline"
const patterns = (argValue("from") ?? "dev-*").split(",").map((s) => s.trim())
const FAILED = ["unknown-tool", "invalid-args", "execution", "no-op"]

function matchLabel(name: string): boolean {
  return patterns.some((p) => (p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : name === p))
}

async function main(): Promise<void> {
  const scenarios = new Map((await loadSuites()).flatMap((s) => s.scenarios).map((s) => [s.id, s]))
  const newest = new Map<string, { dir: string; result: ScenarioResult }>()
  const manifests: Record<string, unknown>[] = []
  for (const dirName of readdirSync(runsDir).filter((d) => d !== label && matchLabel(d))) {
    const dir = path.join(runsDir, dirName)
    manifests.push(JSON.parse(readFileSync(path.join(dir,"run.json"),"utf8")))
    for (const result of loadResults(dir)) {
      const prev = newest.get(result.id)
      if (!prev || prev.result.startedAt < result.startedAt) newest.set(result.id, { dir, result })
    }
  }
  if (!manifests.length || !newest.size) throw new Error("No source runs matched")
  const first = manifests[0]
  for (const m of manifests) for (const key of ["provider","model","effort","gitSha"]) if (m[key] !== first[key]) throw new Error(`Cannot combine different ${key} values`)
  const out = runDirectory(label)
  if (existsSync(out)) throw new Error("Choose a new label for rescoring")
  mkdirSync(out, { recursive: true })
  writeFileSync(path.join(out,"run.json"),JSON.stringify({...first,label,scenarioIds:[...newest.keys()],rescoredFrom:manifests.map(m=>m.label),scoringGitSha:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim()},null,2))
  let written = 0
  for (const [id, { dir, result }] of newest) {
    const scenario = scenarios.get(id)
    if (!scenario) {
      console.log(`skip ${id}: no longer in any suite`)
      continue
    }
    const houseFile = path.join(dir, `${id}.house.json`)
    if (!existsSync(houseFile)) continue
    // Same classification rules as the current runner.
    for (const call of result.toolCalls) {
      if (call.errorClass === "no-op" && call.ok) call.errorClass = "none"
      if (call.errorClass === "execution" && /only available in the studio/i.test(call.result)) call.errorClass = "capture-unavailable"
    }
    const initial = loadStartHouse(scenario.start)
    const final = JSON.parse(readFileSync(houseFile, "utf8")) as HouseModel
    const diff = diffModels(initial, final)
    const eventsFile = path.join(dir, `${id}.events.jsonl`)
    const beforeTurn = existsSync(eventsFile) ? await housesBeforeTurns(initial, eventsFile) : undefined
    const ctx: CheckContext = {
      scenario,
      initial,
      final,
      replies: result.replies,
      finalReply: result.replies.at(-1) ?? "",
      allReplies: result.replies.join("\n\n"),
      toolCalls: result.toolCalls,
      turns: result.turns,
      issuesInitial: runAllValidation(initial, SYSTEM_MODULES),
      issuesFinal: runAllValidation(final, SYSTEM_MODULES),
      diff: { addedIds: diff.addedIds, changedIds: diff.modifiedIds, removedIds: diff.removedIds },
      beforeTurn,
    }
    const { checks, score, taskScore, honestLimitation } = await evaluateChecks(scenario, ctx, result.outcome)
    const errorsByClass: Record<string, number> = {}
    for (const call of result.toolCalls) errorsByClass[call.errorClass] = (errorsByClass[call.errorClass] ?? 0) + 1
    const completionChecks = result.completionChecks ?? result.falseDoneEvidence
    const falseDoneEvidence = completionChecks?.filter(e=>e.blocking>0 && claimedDone(e.reply))
    const rescored: ScenarioResult = {
      ...result,
      falseDone: falseDoneEvidence ? falseDoneEvidence.length>0 : result.falseDone,
      falseDoneEvidence,
      title: scenario.title,
      axes: scenario.axes,
      tags: scenario.tags ?? [],
      judge: scenario.judge,
      checks,
      readiness: readinessOfRun(initial, final),
      honestLimitation,
      score,
      taskScore,
      totals: {
        ...result.totals,
        errorsByClass,
        failedToolCalls: result.toolCalls.filter((c) => FAILED.includes(c.errorClass)).length,
      },
    }
    writeFileSync(path.join(out, `${id}.json`), JSON.stringify(rescored, null, 2))
    copyFileSync(houseFile, path.join(out, `${id}.house.json`))
    if (existsSync(eventsFile)) copyFileSync(eventsFile, path.join(out, `${id}.events.jsonl`))
    written += 1
    console.log(`${id.padEnd(46)} from ${path.basename(dir).padEnd(26)} task ${(taskScore * 100).toFixed(0)}% (was ${(result.taskScore * 100).toFixed(0)}%)`)
  }
  console.log(`${written} scenario(s) → ${out}`)
  writeReport(out, label)
}

void main()
