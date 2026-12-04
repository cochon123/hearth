/**
 * Replay the refused `house_change` calls of saved runs against the code as it is now. No model is called.
 *
 *   pnpm tsx tools/bench/replay-refused.ts <run-label> [<run-label> ...] [--json out.json]
 *
 * Each saved scenario is replayed call by call from its starting house, the way the run made them. A call the run
 * had refused is tried on the new code in place and then put back (the run's house did not change, and neither
 * does the replay's), so every refused call meets the same house it met when the model made it. A call the run had
 * accepted is applied for real, so the replay does not drift. Nothing live is used.
 *
 * Caveat: ids that the catalogue's own generators invented (auto-placed outlets, pipes) differ from run to run, so a
 * later call that names one of them cannot be matched; such a call is reported, never counted as accepted.
 */
import { existsSync, readdirSync, writeFileSync } from "node:fs"
import { HeadlessExecutor } from "@/agent/executor/headless-executor"
import { createToolCatalog } from "@/agent/tools/tool-catalog"
import { LANGUAGE_EXTENSION, existingSession, settleCopy } from "@hearth/language"
import { runDirectory } from "../../packages/bench/src/storage"
import { loadScenarios, savedCalls, startOf } from "./saved-runs"
import type { Scenario } from "./types"

const CATALOG = createToolCatalog([], LANGUAGE_EXTENSION)

interface Row {
  run: string
  scenario: string
  tool: string
  /** What the saved run was told. */
  was: string
  /** What the code now says. */
  now: "accepted" | "refused" | "not replayable"
  reason: string
}

async function replay(run: string, dir: string, scenarios: Map<string, Scenario>): Promise<Row[]> {
  const rows: Row[] = []
  const ids = readdirSync(dir)
    .filter((f) => f.endsWith(".events.jsonl"))
    .map((f) => f.slice(0, -".events.jsonl".length))
  for (const id of ids) {
    const scenario = scenarios.get(id)
    if (!scenario) continue
    const calls = savedCalls(dir, id)
    if (!calls.some((c) => c.tool === "house_change")) continue
    const executor = new HeadlessExecutor({ model: startOf(dir, id, scenario), tools: CATALOG })
    executor.beginTurn("replay")
    let first = true
    for (const [index, call] of calls.entries()) {
      if (!call.continuation && !first) {
        settleCopy(executor.scope, executor.context())
        executor.endTurn()
        executor.beginTurn(`replay-${index}`)
      }
      // A follow-up inside the same request (a continuation) keeps the pass.
      first = false
      if (call.tool === "house_change" && !call.ok) {
        const session = existingSession(executor.scope)
        const held = session?.copy ?? null
        const heldFields = held ? { ...held } : null
        const record = session ? { ...session.record } : null
        let result
        try {
          result = await executor.run("house_change", call.args)
        } catch (error) {
          result = { ok: false, text: String(error) }
        }
        // Put the pass back as it was: the run's house did not change with this call.
        const now = existingSession(executor.scope)
        if (now) {
          now.copy = held
          if (held && heldFields) Object.assign(held, heldFields)
          if (record) Object.assign(now.record, record)
        }
        rows.push({
          run,
          scenario: id,
          tool: "house_change",
          was: "refused",
          now: result.ok ? "accepted" : "refused",
          reason: result.ok ? "" : result.text.replace(/\s+/g, " ").slice(0, 240),
        })
        continue
      }
      try {
        const result = await executor.run(call.tool, call.args ?? {})
        // A call the run had accepted and the code now refuses is a regression, unless it names an id a generator invented.
        if (call.tool === "house_change" && !result.ok) {
          rows.push({ run, scenario: id, tool: "house_change", was: "accepted", now: "refused", reason: result.text.replace(/\s+/g, " ").slice(0, 240) })
        }
      } catch {
        // A refused action throws before the house is replaced; the saved run recorded that and carried on.
      }
    }
    settleCopy(executor.scope, executor.context())
    executor.endTurn()
  }
  return rows
}

async function main() {
  const args = process.argv.slice(2)
  const jsonAt = args.indexOf("--json")
  const out = jsonAt >= 0 ? args.splice(jsonAt, 2)[1] : undefined
  const scenarios = await loadScenarios()
  const all: Row[] = []
  for (const run of args) {
    const dir = runDirectory(run)
    if (!existsSync(dir)) {
      console.log(`${run}: no saved run at ${dir}`)
      continue
    }
    const rows = await replay(run, dir, scenarios)
    all.push(...rows)
    const refusedBefore = rows.filter((r) => r.was === "refused")
    const accepted = refusedBefore.filter((r) => r.now === "accepted").length
    console.log(`\n${run}: ${refusedBefore.length} refused house_change calls; now accepted ${accepted}, still refused ${refusedBefore.length - accepted}`)
    for (const r of refusedBefore) console.log(`  ${r.scenario} · ${r.now}${r.reason ? ` · ${r.reason}` : ""}`)
    for (const r of rows.filter((x) => x.was === "accepted")) console.log(`  REGRESSION? ${r.scenario} was accepted, now refused · ${r.reason}`)
  }
  const was = all.filter((r) => r.was === "refused")
  const accepted = was.filter((r) => r.now === "accepted").length
  console.log(`\nTotal: ${was.length} refused calls; now accepted ${accepted}; still refused ${was.length - accepted}`)
  if (out) writeFileSync(out, JSON.stringify(all, null, 2))
}

void main()
