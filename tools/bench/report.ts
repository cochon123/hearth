/**
 * Bench summary: one score card per axis, then per suite and per scenario.
 * Reads every <scenario>.json in a run folder, plus judges/*.json written by
 * the visual and reading judges (see README).
 */
// the ledger reads the compiler's building: loading the checks is what lets a house be checked (an entry point loads them before it builds a ledger)
import "../../packages/checks/src/index";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { writeJsonAtomic } from "../../packages/bench/src/storage"
import { scoreboard, measurements } from "../../packages/bench/src/scoreboard"
import { toDynamicToolSpecs } from "@/agent/tools/registry"
import { buildDeveloperInstructions } from "@/agent/prompt"
import { BENCH_INSTRUCTIONS_NOTE } from "./runner"
import type { ScenarioResult } from "./types"
import { missionOf, scoreboardLine } from "../../packages/rules/src/index"
import { runScoreboard } from "./scoreboard"

export interface JudgeEntry {
  id: string
  /** 0..10 overall: would a client be happy with this result? */
  overall: number
  scores?: Record<string, number>
  notes?: string
  judge?: string
}

const FAILED = ["unknown-tool", "invalid-args", "execution", "no-op"]

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function mean(values: number[]): number {
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`
const k = (v: number) => `${(v / 1000).toFixed(1)}k`
const sec = (ms: number) => `${(ms / 1000).toFixed(0)}s`

export function staticContext() {
  const specs = toDynamicToolSpecs()
  const specChars = JSON.stringify(specs).length
  const instructions = `${buildDeveloperInstructions({ visualReview: false })}\n\n${BENCH_INSTRUCTIONS_NOTE}`
  const tools = specs.reduce((n, s) => n + (s.type === "namespace" ? s.tools.length : 1), 0)
  return { tools, toolSpecChars: specChars, instructionChars: instructions.length, approxFixedTokens: Math.round((specChars + instructions.length) / 4) }
}

export function loadResults(dir: string): ScenarioResult[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.endsWith(".house.json") && !f.startsWith("summary") && !["run.json","stopped.json","catalog.json"].includes(f))
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as ScenarioResult)
    .filter(r => typeof r.id === "string" && Array.isArray(r.toolCalls))
    .sort((a, b) => a.id.localeCompare(b.id))
}

export function loadJudges(dir: string): Map<string, JudgeEntry[]> {
  const out = new Map<string, JudgeEntry[]>()
  const judgeDir = path.join(dir, "judges")
  if (!existsSync(judgeDir)) return out
  for (const file of readdirSync(judgeDir).filter((f) => f.endsWith(".json"))) {
    const entries = JSON.parse(readFileSync(path.join(judgeDir, file), "utf8")) as JudgeEntry[]
    for (const entry of entries) out.set(entry.id, [...(out.get(entry.id) ?? []), { ...entry, judge: entry.judge ?? file.replace(/\.json$/, "") }])
  }
  return out
}

export function summarize(results: ScenarioResult[], judges: Map<string, JudgeEntry[]>) {
  const calls = results.flatMap((r) => r.toolCalls)
  const counted = calls.filter((c) => c.errorClass !== "capture-unavailable" && !c.tool.endsWith("(plan check)"))
  const failed = counted.filter((c) => FAILED.includes(c.errorClass))
  const byClass: Record<string, number> = {}
  for (const c of failed) byClass[c.errorClass] = (byClass[c.errorClass] ?? 0) + 1
  const byTool = new Map<string, { calls: number; failed: number; resultChars: number; sample?: string }>()
  for (const c of counted) {
    const t = byTool.get(c.tool) ?? { calls: 0, failed: 0, resultChars: 0 }
    t.calls += 1
    t.resultChars += c.resultChars
    if (FAILED.includes(c.errorClass)) {
      t.failed += 1
      t.sample ??= `${c.errorClass}: ${c.result.slice(0, 220)}`
    }
    byTool.set(c.tool, t)
  }
  const turns = results.flatMap((r) => r.turns)
  const flex = results.filter((r) => r.axes.includes("flexibility"))
  const judged = results.filter((r) => judges.has(r.id))
  const suites = [...new Set(results.map((r) => r.suite))].sort().map((suite) => {
    const rs = results.filter((r) => r.suite === suite)
    return {
      suite,
      scenarios: rs.length,
      completed: rs.filter((r) => r.outcome === "completed").length,
      taskScore: mean(rs.map((r) => r.taskScore)),
      score: mean(rs.map((r) => r.score)),
      failedActionRate: (() => {
        const cs = rs.flatMap((r) => r.toolCalls).filter((c) => c.errorClass !== "capture-unavailable" && !c.tool.endsWith("(plan check)"))
        return cs.length ? cs.filter((c) => FAILED.includes(c.errorClass)).length / cs.length : 0
      })(),
      medianWallMs: median(rs.map((r) => r.wallMs)),
      meanInputTokens: mean(rs.map((r) => r.totals.usage.inputTokens)),
      judgeOverall: mean(rs.filter((r) => judges.has(r.id)).map((r) => mean(judges.get(r.id)!.map((j) => j.overall)))),
    }
  })

  return {
    scenarios: results.length,
    completed: results.filter((r) => r.outcome === "completed").length,
    timeouts: results.filter((r) => r.outcome === "timeout").length,
    errors: results.filter((r) => r.outcome === "error").length,
    static: staticContext(),
    axes: {
      errors: {
        actions: counted.length,
        failed: failed.length,
        failedRate: counted.length ? failed.length / counted.length : 0,
        byClass,
        scenariosWithFailures: results.filter((r) => r.totals.failedToolCalls > 0).length,
        worstTools: [...byTool.entries()].filter(([, t]) => t.failed > 0).sort((a, b) => b[1].failed - a[1].failed).slice(0, 12)
          .map(([tool, t]) => ({ tool, ...t })),
      },
      context: {
        meanInputTokensPerScenario: mean(results.map((r) => r.totals.usage.inputTokens)),
        meanCachedShare: (() => {
          const input = results.reduce((s, r) => s + r.totals.usage.inputTokens, 0)
          return input ? results.reduce((s, r) => s + r.totals.usage.cachedInputTokens, 0) / input : 0
        })(),
        meanOutputTokensPerScenario: mean(results.map((r) => r.totals.usage.outputTokens)),
        medianPeakInputTokens: median(results.map((r) => r.totals.peakInputTokens)),
        maxPeakInputTokens: Math.max(0, ...results.map((r) => r.totals.peakInputTokens)),
        meanModelCallsPerTurn: mean(turns.map((t) => t.modelCalls)),
        meanHouseContextChars: mean(turns.map((t) => t.houseContextChars)),
        meanToolResultCharsPerScenario: mean(results.map((r) => r.totals.toolResultChars)),
        heaviestResults: [...byTool.entries()].sort((a, b) => b[1].resultChars - a[1].resultChars).slice(0, 10)
          .map(([tool, t]) => ({ tool, calls: t.calls, totalChars: t.resultChars, meanChars: Math.round(t.resultChars / t.calls) })),
      },
      flexibility: {
        scenarios: flex.length,
        taskScore: mean(flex.map((r) => r.taskScore)),
        fullyPassed: flex.filter((r) => r.taskScore === 1).length,
      },
      quality: {
        taskScore: mean(results.map((r) => r.taskScore)),
        score: mean(results.map((r) => r.score)),
        fullyPassed: results.filter((r) => r.score === 1).length,
        blockingIntroduced: results.reduce((s, r) => s + r.validation.blockingIntroduced, 0),
        scenariosIntroducingBlocking: results.filter((r) => r.validation.blockingIntroduced > 0).length,
        plainWordsFailures: results.filter((r) => r.checks.some((c) => c.id === "builtin.plain-words" && !c.pass)).length,
        clientWordsFailures: results.filter((r) => r.checks.some((c) => c.id === "builtin.client-words" && !c.pass)).length,
        judged: judged.length,
        judgeOverall: mean(judged.map((r) => mean(judges.get(r.id)!.map((j) => j.overall)))),
        judgeScores: Object.fromEntries(
          ["request", "design", "collateral", "honesty", "communication"].map((key) => [
            key,
            mean(judged.flatMap((r) => judges.get(r.id)!.map((j) => j.scores?.[key]).filter((v): v is number => typeof v === "number"))),
          ]),
        ),
      },
      speed: {
        medianScenarioMs: median(results.map((r) => r.wallMs)),
        medianTurnMs: median(turns.map((t) => t.wallMs)),
        p90TurnMs: (() => { const s = turns.map((t) => t.wallMs).sort((a, b) => a - b); return s[Math.floor(s.length * 0.9)] ?? 0 })(),
        medianFirstToolMs: median(turns.filter((t) => t.firstToolMs !== undefined).map((t) => t.firstToolMs!)),
        medianFirstChangeMs: median(turns.filter((t) => t.firstMutationMs !== undefined).map((t) => t.firstMutationMs!)),
        meanActionsPerTurn: mean(turns.map((t) => t.toolCalls)),
        meanFollowUpsPerTurn: mean(turns.map((t) => t.continuations)),
      },
    },
    suites,
  }
}

export function writeReport(dir: string, label: string): void {
  const results = loadResults(dir)
  if (!results.length) {
    console.log("no finished scenarios to summarize")
    return
  }
  const judges = loadJudges(dir)
  const s = summarize(results, judges)
  const a = s.axes
  const manifest = JSON.parse(readFileSync(path.join(dir,"run.json"),"utf8"))
  const stable = scoreboard(results,manifest)
  const lines: string[] = []
  lines.push(`# Harness bench — ${label}`)
  lines.push("")
  lines.push(`${results[0].model} · effort ${results[0].effort} · ${s.scenarios} scenarios (${s.completed} completed, ${s.timeouts} timed out, ${s.errors} errors) · generated ${new Date().toISOString().slice(0, 16)}Z`)
  lines.push("")
  lines.push(`New blocking: ${stable.blockingIntroduced} in ${stable.scenariosWithBlocking} scenarios · false done: ${stable.falseDone} · no-op rate: ${pct(stable.noOpRate)}`)
  const ready = stable.readiness
  if (ready.scenarios) lines.push(`Readiness ledger (${ready.scenarios} scenarios): open before ${ready.openBefore}, open after ${ready.openAfter} (failed ${ready.failedAfter}, needs input ${ready.needsInputAfter}) · provisional ${ready.provisionalAfter} · closed ${ready.closed}, opened ${ready.opened}, worsened ${ready.worsened} · dropped without proof ${ready.droppedWithoutProof} · ready at the end ${ready.scenariosReadyAfter}`)
  // The mission number, over the houses the repository carries (the same on every machine): houses ready, and how much of what they owe is proven on a verified record.
  let mission: Record<string, number> | null = null
  try {
    const run = runScoreboard({ repoOnly: true })
    mission = missionOf(run.board)
    lines.push(scoreboardLine(run.board) + " (the repository's houses; `pnpm ledger:scoreboard` for this machine's)")
  } catch (e) {
    lines.push(`Mission: unavailable (${String((e as Error).message ?? e).split("\n")[0]})`)
  }
  if (!stable.usageAvailable || !stable.roundsAvailable) lines.push("Provider telemetry is incomplete: token or model-round measurements are unavailable where indicated; trace counters are not token estimates.")
  lines.push("")
  lines.push("## Score card")
  lines.push("")
  lines.push("| axis | headline | detail |")
  lines.push("| --- | --- | --- |")
  lines.push(`| Tool errors | **${pct(a.errors.failedRate)}** of ${a.errors.actions} actions failed | ${Object.entries(a.errors.byClass).map(([c, n]) => `${c} ${n}`).join(", ") || "none"} · ${a.errors.scenariosWithFailures}/${s.scenarios} scenarios hit one |`)
  lines.push(`| Context | **${stable.usageAvailable ? k(a.context.meanInputTokensPerScenario) : "unavailable"}** input tokens / scenario | peak prompt median ${k(a.context.medianPeakInputTokens)}, max ${k(a.context.maxPeakInputTokens)} · ${pct(a.context.meanCachedShare)} cached · fixed per call ≈ ${k(s.static.approxFixedTokens)} tokens (${s.static.tools} tools, ${k(s.static.toolSpecChars)} chars of tool text, ${k(s.static.instructionChars)} chars of instructions) · ${stable.roundsAvailable ? a.context.meanModelCallsPerTurn.toFixed(1) : "unavailable"} model calls / turn |`)
  lines.push(`| Flexibility | **${pct(a.flexibility.taskScore)}** task checks on ${a.flexibility.scenarios} unusual requests | ${a.flexibility.fullyPassed} fully passed |`)
  lines.push(`| Quality | **${pct(a.quality.taskScore)}** task checks · ${pct(a.quality.score)} with built-ins | ${a.quality.fullyPassed}/${s.scenarios} perfect · ${a.quality.blockingIntroduced} new blocking findings in ${a.quality.scenariosIntroducingBlocking} scenarios · ${a.quality.plainWordsFailures} replies with coding words · ${a.quality.clientWordsFailures} with checker jargon${a.quality.judged ? ` · judges ${a.quality.judgeOverall.toFixed(1)}/10 on ${a.quality.judged}` : ""} |`)
  lines.push(`| Speed | **${sec(a.speed.medianTurnMs)}** median per message | p90 ${sec(a.speed.p90TurnMs)} · first action ${sec(a.speed.medianFirstToolMs)} · first change ${sec(a.speed.medianFirstChangeMs)} · ${a.speed.meanActionsPerTurn.toFixed(1)} actions / message · ${a.speed.meanFollowUpsPerTurn.toFixed(2)} automatic follow-ups / message |`)
  if (a.quality.judged) {
    lines.push("")
    lines.push(`Judges (0–10): ${Object.entries(a.quality.judgeScores).map(([key, v]) => `${key} ${v.toFixed(1)}`).join(" · ")} · overall ${a.quality.judgeOverall.toFixed(1)}`)
  }
  lines.push("")
  lines.push("## Suites")
  lines.push("")
  lines.push("| suite | scenarios | completed | task score | failed actions | median time | input tokens | judges |")
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
  for (const x of s.suites) {
    lines.push(`| ${x.suite} | ${x.scenarios} | ${x.completed} | ${pct(x.taskScore)} | ${pct(x.failedActionRate)} | ${sec(x.medianWallMs)} | ${measurements(results.filter(r=>r.suite===x.suite)).usageAvailable ? k(x.meanInputTokens) : "unavailable"} | ${x.judgeOverall ? x.judgeOverall.toFixed(1) : "–"} |`)
  }
  lines.push("")
  lines.push("## Actions that fail most")
  lines.push("")
  lines.push("| action | calls | failed | first failure |")
  lines.push("| --- | ---: | ---: | --- |")
  for (const t of a.errors.worstTools) lines.push(`| ${t.tool} | ${t.calls} | ${t.failed} | ${(t.sample ?? "").replace(/\|/g, "/").replace(/\n/g, " ")} |`)
  lines.push("")
  lines.push("## Heaviest results sent back to the model")
  lines.push("")
  lines.push("| action | calls | total chars | mean chars |")
  lines.push("| --- | ---: | ---: | ---: |")
  for (const t of a.context.heaviestResults) lines.push(`| ${t.tool} | ${t.calls} | ${t.totalChars} | ${t.meanChars} |`)
  lines.push("")
  lines.push("## Scenarios")
  lines.push("")
  lines.push("| scenario | outcome | task | all | judges | time | actions (failed) | input tok | peak | new blocking | failed checks |")
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |")
  for (const r of results) {
    const failedChecks = r.checks.filter((c) => !c.pass).map((c) => c.id.replace(/^builtin\./, "·")).join(", ")
    const judged = judges.get(r.id)
    lines.push(`| ${r.id} | ${r.outcome} | ${pct(r.taskScore)} | ${pct(r.score)} | ${judged ? mean(judged.map((j) => j.overall)).toFixed(1) : "–"} | ${sec(r.wallMs)} | ${r.totals.toolCalls} (${r.totals.failedToolCalls}) | ${r.turns.every(t=>t.usageAvailable) ? k(r.totals.usage.inputTokens) : "unavailable"} | ${k(r.totals.peakInputTokens)} | ${r.validation.blockingIntroduced} | ${failedChecks} |`)
  }
  lines.push("")
  writeFileSync(path.join(dir, "summary.md"), lines.join("\n"))
  writeJsonAtomic(path.join(dir, "summary.json"), { ...s, ...stable, mission, expectedScenarios: manifest.scenarioIds.length, complete: results.length === manifest.scenarioIds.length })
  console.log(`summary: ${path.join(dir, "summary.md")}`)
}
