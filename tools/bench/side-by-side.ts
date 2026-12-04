/**
 * Two conditions side by side, each made of one or more finished runs of the same scenarios.
 *
 *   pnpm tsx tools/bench/side-by-side.ts --a step3-baseline,step3-baseline-2 --b step3-language-2,step3-language-3
 *
 * Prints, per run and as a mean per condition: requests achieved, the readiness ledger (open obligations, newly opened,
 * dropped without proof), model rounds per message and what the language actions were used for. Nothing is estimated;
 * a number the provider did not report is shown as "n/a".
 */
import path from "node:path"
import { runDirectory } from "../../packages/bench/src/storage"
import { measurements } from "../../packages/bench/src/scoreboard"
import { loadResults } from "./report"

const args = process.argv.slice(2)
const argValue = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const labels = (name: string) => (argValue(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean)

const LANGUAGE_TOOLS = ["house_read", "house_ask", "house_change", "house_keep", "house_discard"]

function describeRun(label: string) {
  const results = loadResults(runDirectory(label))
  const m = measurements(results as never)
  const turns = results.flatMap((r) => r.turns)
  const calls = results.flatMap((r) => r.toolCalls)
  const usedLanguage = (tool: string) => calls.filter((c) => c.tool === tool).length
  const r = m.readiness
  const copies = results.map((x) => x.privateCopies).filter((c): c is NonNullable<typeof c> => Boolean(c))
  return {
    label,
    scenarios: results.length,
    completed: m.completed,
    taskScore: m.taskScore,
    achieved: results.filter((x) => x.taskScore === 1).length,
    blockingIntroduced: m.blockingIntroduced,
    falseDone: m.falseDone,
    rounds: m.roundsPerMessage,
    messages: turns.length,
    secondsMedian: m.medianSecondsPerMessage,
    actionsPerMessage: turns.length ? calls.length / turns.length : 0,
    openBefore: r.openBefore,
    openAfter: r.openAfter,
    netOpen: r.openAfter - r.openBefore,
    opened: r.opened,
    worsened: r.worsened,
    closed: r.closed,
    dropped: r.droppedWithoutProof,
    failedActionRate: m.failedActionRate,
    inputTokens: m.inputTokensPerScenario,
    language: Object.fromEntries(LANGUAGE_TOOLS.map((t) => [t, usedLanguage(t)])),
    scenariosUsingLanguage: results.filter((x) => x.toolCalls.some((c) => LANGUAGE_TOOLS.includes(c.tool))).length,
    keptAtEnd: copies.reduce((n, c) => n + c.keptAtEnd, 0),
    refused: copies.reduce((n, c) => n + c.refused, 0),
  }
}

const f = (v: number | null | undefined, digits = 2) => (v === null || v === undefined ? "n/a" : Number(v.toFixed(digits)).toString())
const mean = (xs: (number | null)[]) => {
  const have = xs.filter((x): x is number => x !== null)
  return have.length === xs.length && have.length ? have.reduce((a, b) => a + b, 0) / have.length : null
}

const conditions = [
  { name: "catalogue only", runs: labels("a").map(describeRun) },
  { name: "catalogue + language", runs: labels("b").map(describeRun) },
]

const rows: [string, (r: ReturnType<typeof describeRun>) => number | null, number?][] = [
  ["requests achieved (of 15, all checks pass)", (r) => r.achieved, 0],
  ["task score (mean of scenarios)", (r) => r.taskScore, 3],
  ["rounds per message", (r) => r.rounds],
  ["median seconds per message", (r) => r.secondsMedian, 1],
  ["actions per message", (r) => r.actionsPerMessage, 1],
  ["open obligations at the start (sum)", (r) => r.openBefore, 0],
  ["open obligations at the end (sum)", (r) => r.openAfter, 0],
  ["net change in open obligations", (r) => r.netOpen, 0],
  ["newly opened (ledger difference)", (r) => r.opened, 0],
  ["got worse (ledger difference)", (r) => r.worsened, 0],
  ["closed on a named source", (r) => r.closed, 0],
  ["dropped without proof", (r) => r.dropped, 0],
  ["new blocking findings (usual checks)", (r) => r.blockingIntroduced, 0],
  ["false done", (r) => r.falseDone, 0],
  ["failed action rate", (r) => r.failedActionRate, 3],
  ["input tokens per scenario (k)", (r) => (r.inputTokens === null ? null : r.inputTokens / 1000), 0],
]

const header = ["measurement", ...conditions.flatMap((c) => [...c.runs.map((r) => r.label), `**${c.name} mean**`])]
console.log(`| ${header.join(" | ")} |`)
console.log(`| ${header.map((_, i) => (i === 0 ? "---" : "---:")).join(" | ")} |`)
for (const [name, pick, digits] of rows) {
  const cells = conditions.flatMap((c) => [...c.runs.map((r) => f(pick(r), digits ?? 2)), `**${f(mean(c.runs.map(pick)), digits ?? 2)}**`])
  console.log(`| ${name} | ${cells.join(" | ")} |`)
}
console.log("")
for (const c of conditions) {
  for (const r of c.runs) {
    if (r.scenariosUsingLanguage || c.name.includes("language")) {
      console.log(`${path.basename(r.label)}: language actions used in ${r.scenariosUsingLanguage}/${r.scenarios} scenarios — ${Object.entries(r.language).map(([t, n]) => `${t} ${n}`).join(", ")}; copies kept by the end-of-pass rule ${r.keptAtEnd}; changes refused ${r.refused}`)
    }
  }
}

// Per scenario: the mean over each condition's runs, so one scenario's change can be traced.
const perScenario = (labels: string[]) => {
  const byId = new Map<string, { task: number[]; rounds: number[]; opened: number[]; net: number[]; used: number }>()
  for (const label of labels) {
    for (const r of loadResults(runDirectory(label))) {
      const row = byId.get(r.id) ?? { task: [], rounds: [], opened: [], net: [], used: 0 }
      row.task.push(r.taskScore)
      row.rounds.push(r.turns.reduce((n, t) => n + t.modelCalls, 0) / Math.max(1, r.turns.length))
      if (r.readiness) {
        row.opened.push(r.readiness.opened)
        row.net.push(r.readiness.after.open - r.readiness.before.open)
      }
      if (r.toolCalls.some((c) => LANGUAGE_TOOLS.includes(c.tool))) row.used += 1
      byId.set(r.id, row)
    }
  }
  return byId
}
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const [one, two] = conditions.map((c) => perScenario(c.runs.map((r) => r.label)))
console.log("\n| scenario | task: catalogue | task: +language | rounds: catalogue | rounds: +language | opened: catalogue | opened: +language | runs using language |")
console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
for (const id of [...new Set([...one!.keys(), ...two!.keys()])].sort()) {
  const a = one!.get(id)
  const b = two!.get(id)
  console.log(`| ${id} | ${f(avg(a?.task ?? []), 2)} | ${f(avg(b?.task ?? []), 2)} | ${f(avg(a?.rounds ?? []), 1)} | ${f(avg(b?.rounds ?? []), 1)} | ${f(avg(a?.opened ?? []), 1)} | ${f(avg(b?.opened ?? []), 1)} | ${b?.used ?? 0}/${b?.task.length ?? 0} |`)
}
