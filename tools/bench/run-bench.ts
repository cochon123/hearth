/**
 * Harness bench — how well, how fast and how cheaply the live AI works the house.
 *
 *   HEARTH_LIVE_CODEX=1 pnpm eval:bench                          # every suite
 *   HEARTH_LIVE_AI=1 pnpm bench --language ...                   # also offer the general language actions
 *   HEARTH_LIVE_CODEX=1 pnpm eval:bench -- --suite edit-simple   # one suite
 *   HEARTH_LIVE_CODEX=1 pnpm eval:bench -- --scenarios edit-simple.bigger-kitchen --rerun
 *   pnpm eval:bench -- --list                                    # print scenarios, no model
 *   pnpm eval:bench -- --report --label <label>                  # rebuild the summary only
 *
 * Results: eval/bench/runs/<label>/<scenario>.json (+ .house.json), summary.md/json.
 * Resumable: finished scenarios are skipped unless --rerun. Live runs share a
 * machine-wide cap (HEARTH_BENCH_SLOTS, default 3).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync, copyFileSync, unlinkSync } from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { resumeManifest, type RunManifest } from "../../packages/bench/src/resume"
import { runDirectory, writeJsonAtomic } from "../../packages/bench/src/storage"
import { isStudioProvider } from "@/agent/providers"
import { catalog } from "./catalog"
import { reconcileCodexUsage } from "../../packages/bench/src/codex-usage"
import { reconcileCursorUsage } from "../../packages/bench/src/cursor-usage"
import { loadResults } from "./report"
import { compare } from "./compare"
import { fileURLToPath, pathToFileURL } from "node:url"
import { dryRunScenario, runScenario } from "./runner"
import { acquireSlot } from "../../packages/bench/src/slots"
import { writeReport } from "./report"
import { startLabel } from "./houses"
import type { Scenario, Suite } from "./types"

const args = process.argv.slice(2)
const argValue = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : undefined
}
const argFlag = (name: string) => args.includes(`--${name}`)
const list = (value: string | undefined) => value?.split(",").map((s) => s.trim()).filter(Boolean)

const benchDir = path.dirname(fileURLToPath(import.meta.url))
const provider = argValue("provider") ?? "codex"
if (!isStudioProvider(provider)) throw new Error(`Unknown provider: ${provider}`)
const cfg = {
  provider,
  // Grok Build (and the older Cursor program the first Grok runs used) defaults to Grok at high, as the app does
  model: argValue("model") ?? (provider === "grok" ? "grok-4.7" : provider === "cursor" ? "grok-4.6" : "gpt-6.1-terra"),
  effort: argValue("effort") ?? (provider === "grok" || provider === "cursor" ? "high" : "low"),
  turnTimeoutMs: Number(argValue("timeout") ?? 600_000),
  setupTimeoutMs: Number(argValue("setup-timeout") ?? 180_000),
  concurrency: Number(argValue("concurrency") ?? 3),
  suites: list(argValue("suite")),
  scenarios: list(argValue("scenarios")),
  tags: list(argValue("tags")),
  rerun: argFlag("rerun"),
}
// The general language actions (read the whole house, ask by script, change on a private copy) are offered only on request.
// --language-first also tells the model to make its changes that way: it measures the actions when they are used, not
// only when the model chooses them.
const languageFirst = argFlag("language-first")
const language = argFlag("language") || languageFirst
if (language) process.env.HEARTH_LANGUAGE_TOOLS = languageFirst ? "prefer" : "1"
const label = argValue("label") ?? `${cfg.provider}-${cfg.model}-${cfg.effort}`
const outDir = runDirectory(label)
if (argValue("out")) throw new Error("Run output is fixed outside git; use --label")

export async function loadSuites(): Promise<Suite[]> {
  const dir = path.join(benchDir, "suites")
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("_")).sort()
  const suites: Suite[] = []
  for (const file of files) {
    // A missing suite must fail the run rather than silently shrink its denominator.
    try {
      const mod = (await import(pathToFileURL(path.join(dir, file)).href)) as { default?: Suite; suite?: Suite }
      const suite = mod.default ?? mod.suite
      if (!suite?.scenarios) throw new Error("no default Suite export")
      suites.push(suite)
    } catch (err) {
      throw new Error(`Cannot load suite ${file}: ${String(err).slice(0, 300)}`)
    }
  }
  const ids = new Set<string>()
  for (const suite of suites) for (const s of suite.scenarios) {
    if (ids.has(s.id)) throw new Error(`duplicate scenario id ${s.id}`)
    ids.add(s.id)
  }
  return suites
}

export const CORE_IDS = new Set([
  "bulk-layout.two-bed-wing", "edit-simple.bigger-kitchen", "edit-simple.bed2-window",
  "finishes-walkthrough.this-wall-sage", "flex-architecture.bay-window", "flex-equipment.ev-charger",
  "multi-turn.just-added", "questions.kitchen-area", "robustness.bearing-walls",
  "robustness.bathroom-same-size", "scratch.cottage", "scratch.family",
  "smoke.rename-study", "systems.ensuite-primary", "systems.fix-plumbing-warnings",
])

function pick(suites: Suite[]): Scenario[] {
  return suites
    .filter((s) => !cfg.suites || cfg.suites.includes(s.name))
    .flatMap((s) => s.scenarios)
    .filter((s) => argValue("subset") !== "core" || CORE_IDS.has(s.id))
    .filter((s) => !cfg.scenarios || cfg.scenarios.includes(s.id))
    .filter((s) => !cfg.tags || (s.tags ?? []).some((t) => cfg.tags!.includes(t)))
}

function fileFor(id: string): string {
  return path.join(outDir, `${id}.json`)
}

/** The account's own usage rows, where the provider has a readback: Codex's and the older Cursor program's. Grok Build has none yet. */
async function usageReadback(runProvider: string): Promise<unknown> {
  if (runProvider === "cursor") return reconcileCursorUsage(outDir,loadResults(outDir))
  if (runProvider === "codex") return reconcileCodexUsage(outDir,loadResults(outDir))
  return `not available for ${runProvider}`
}

async function main(): Promise<void> {
  if (args[0] === "usage") {
    const saved = JSON.parse(readFileSync(path.join(outDir,"run.json"),"utf8"))
    console.log(await usageReadback(saved.provider))
    writeReport(outDir,label); return
  }
  if (args[0] === "compare") { compare(args[1],args[2]); return }
  if (argFlag("catalog")) { console.log(JSON.stringify(await catalog(provider),null,2)); return }
  if (argValue("subset") && argValue("subset") !== "core") throw new Error("Only --subset core is supported")
  for (const value of [cfg.concurrency,cfg.turnTimeoutMs,cfg.setupTimeoutMs]) if (!Number.isFinite(value) || value < 1) throw new Error("Timeouts and concurrency must be positive")
  const suites = await loadSuites()
  if (suites.length !== 11 || suites.flatMap(s=>s.scenarios).length !== 71) throw new Error("Expected 71 scenarios in 11 suites")
  const scenarios = pick(suites)

  if (argFlag("list")) {
    for (const s of scenarios) console.log(`${s.id.padEnd(44)} ${String(s.turns.length).padStart(2)} turn(s)  ${startLabel(s.start).padEnd(22)} ${s.axes.join(",")}  ${s.title}`)
    console.log(`${scenarios.length} scenario(s) in ${suites.length} suite(s)`)
    return
  }
  if (argFlag("dry")) {
    let crashed = 0
    for (const s of scenarios) {
      const checks = await dryRunScenario(s, argValue("reply") ?? "")
      const own = checks.filter((c) => !c.builtIn)
      crashed += own.filter((c) => c.detail?.startsWith("check crashed")).length
      console.log(`${s.id}: ${own.map((c) => `${c.pass ? "PASS" : "fail"} ${c.id}${c.detail ? ` (${c.detail.slice(0, 120)})` : ""}`).join(" · ")}`)
    }
    console.log(crashed ? `${crashed} check(s) crashed` : "no check crashed (on the untouched house, task checks should mostly fail)")
    process.exit(crashed ? 1 : 0)
  }
  if (!scenarios.length) throw new Error("No scenarios selected")
  mkdirSync(outDir, { recursive: true })
  if (argFlag("report")) {
    writeReport(outDir, label)
    return
  }
  if (process.env.HEARTH_LIVE_CODEX !== "1" && process.env.HEARTH_LIVE_AI !== "1") {
    console.error("set HEARTH_LIVE_CODEX=1 to run the bench against the live model (or use --list / --report)")
    process.exit(1)
  }

  const manifestPath = path.join(outDir,"run.json")
  let manifest: RunManifest = {label,gitSha:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),provider,model:cfg.model,effort:cfg.effort,scenarioIds:scenarios.map(s=>s.id),turnTimeoutMs:cfg.turnTimeoutMs,setupTimeoutMs:cfg.setupTimeoutMs,...(language ? {language:true, ...(languageFirst ? {languageFirst:true} : {})} : {})}
  if (existsSync(manifestPath)) {
    const old = JSON.parse(readFileSync(manifestPath,"utf8")) as RunManifest
    let sourceUnchanged = old.gitSha === manifest.gitSha
    if (!sourceUnchanged && argFlag("resume")) {
      try { execFileSync("git",["diff","--quiet",old.gitSha,manifest.gitSha,"--","src","packages/engine","tools/bench/suites","tools/bench/houses","tools/bench/kit.ts","tools/bench/houses.ts","tools/bench/briefs.json","tools/bench/program-contract.ts"]); sourceUnchanged=true } catch { sourceUnchanged=false }
    }
    manifest = resumeManifest(old,manifest,argFlag("resume"),sourceUnchanged)
  }
  writeFileSync(manifestPath,JSON.stringify(manifest,null,2))
  const archive = (id: string) => {
    const dir = path.join(outDir,"attempts",`${id}-${Date.now()}`)
    mkdirSync(dir,{recursive:true})
    for (const name of readdirSync(outDir).filter(name=>name.startsWith(id+"."))) { copyFileSync(path.join(outDir,name),path.join(dir,name)); unlinkSync(path.join(outDir,name)) }
  }
  if (argFlag("retry-incomplete")) {
    if (!argFlag("resume")) throw new Error("--retry-incomplete requires --resume")
    for (const s of scenarios) if (existsSync(fileFor(s.id)) && JSON.parse(readFileSync(fileFor(s.id),"utf8")).outcome !== "completed") archive(s.id)
  }
  if (argFlag("resume") && existsSync(path.join(outDir,"stopped.json"))) { mkdirSync(path.join(outDir,"attempts"),{recursive:true}); copyFileSync(path.join(outDir,"stopped.json"),path.join(outDir,"attempts",`stopped-${Date.now()}.json`)); unlinkSync(path.join(outDir,"stopped.json")) }
  const models = await catalog(provider) as {id:string; defaultEffort:string; efforts:string[]}[]
  const selected = models.find(m=>m.id === (provider === "codex" ? cfg.model : `${provider}::${cfg.model}`))
  if (!selected) throw new Error(`The provider does not advertise ${cfg.model}; refusing to use a fallback`)
  if (selected.efforts.length && !selected.efforts.includes(cfg.effort)) throw new Error(`Unsupported effort ${cfg.effort}`)
  writeFileSync(path.join(outDir,"catalog.json"),JSON.stringify({selected,models},null,2))
  let stopped: string | undefined
  const abort = new AbortController()
  const signalStop = () => { stopped = "Stopped by signal"; abort.abort(); process.exitCode = 130 }
  process.once("SIGINT", signalStop)
  process.once("SIGTERM", signalStop)
  const queue = scenarios.filter((s) => cfg.rerun || !existsSync(fileFor(s.id)))
  console.log(`harness bench: ${queue.length}/${scenarios.length} scenario(s) · ${cfg.model} · effort ${cfg.effort} · ${cfg.concurrency} at a time · ${outDir}`)
  let next = 0
  const worker = async () => {
    for (;;) {
      if (stopped || next >= queue.length) return
      const release = await acquireSlot()
      if (stopped) { release(); return }
      const scenario = queue[next++]
      if (!scenario) { release(); return }
      try {
        console.log(`run  ${scenario.id}`)
        if (existsSync(path.join(outDir,`${scenario.id}.events.jsonl`))) archive(scenario.id)
        const tracePath = path.join(outDir,`${scenario.id}.events.jsonl`)
        writeFileSync(tracePath, "")
        const { result, house } = await runScenario(scenario, {
          signal: abort.signal,
          ...cfg,
          observe: event => appendFileSync(tracePath,JSON.stringify(event)+"\n"),
          log: (line) => console.log(`[${scenario.id}]${line}`),
        })
        writeJsonAtomic(fileFor(scenario.id), {...result,executionGitSha:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim()})
        writeFileSync(path.join(outDir, `${scenario.id}.house.json`), JSON.stringify(house))
        const failed = result.checks.filter((c) => !c.pass)
        console.log(
          `done ${scenario.id} · ${result.outcome} · ${Math.round(result.wallMs / 1000)}s · score ${(result.score * 100).toFixed(0)}% · ` +
          `${result.totals.toolCalls} actions (${result.totals.failedToolCalls} failed) · ${Math.round(result.totals.usage.inputTokens / 1000)}k in` +
          (failed.length ? ` · failed: ${failed.map((c) => c.id).join(", ")}` : ""),
        )
        if (/quota|usage limit|rate.?limit|unauthorized|not (?:available|supported)|access.*denied|not signed|not permitted|limit.*reached|insufficient|no longer available/i.test(result.error ?? "")) {
          stopped = result.error
          console.error(`Stopping provider: ${stopped}`)
        }
        writeReport(outDir,label)
      } catch (err) {
        console.error(`fail ${scenario.id}: ${String(err)}`)
      } finally {
        release()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, Math.max(1, Math.floor(cfg.concurrency))) }, worker))
  console.log("Usage readback:", await usageReadback(provider))
  writeReport(outDir, label)
  process.off("SIGINT", signalStop)
  process.off("SIGTERM", signalStop)
  if (stopped) { writeFileSync(path.join(outDir,"stopped.json"),JSON.stringify({reason:stopped,at:new Date().toISOString()})); process.exitCode=2 }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) void main()
