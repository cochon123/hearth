import { existsSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { changedMembers, docAt, invalidated } from "@hearth/model"
import { shadowStep, startShadow } from "@hearth/model/shadow"
import { changedKeys, compile, dirtyKeys } from "../../packages/compiler/src/index"
import { runDirectory } from "../../packages/bench/src/storage"
import { replayRuns } from "./command-use"

// The saved runs live outside the repository (~/.cache/hearth-bench/runs); where a machine has none, there is nothing to replay.
// The runs the shadow replay is measured on (`shadow-runs.txt`), one label to a line.
const RUNS = readFileSync(new URL("./shadow-runs.txt", import.meta.url), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
const have = RUNS.filter((label) => existsSync(runDirectory(label)))

const compilerProducts = new Set(["plumbing/building", "structure/building", "members/building", "electrical/building",
  "placements/building", "hvac/building", "routes/building", "finishes/building"])

// A changed `faces/<storey>` is covered by `faces/<storey>` or by `labels/<storey>` (the compiler keeps the names of the rooms in the one product; the model announces them apart).
const missed = (changed: ReadonlySet<string>, announced: ReadonlySet<string>): string[] =>
  [...changed].filter((k) => !announced.has(k) && !(k.startsWith("faces/") && announced.has(`labels/${k.slice("faces/".length)}`)))

// Every document is the "after" of one transaction and the "before" of the next: compiled once, and kept for the next (a history only grows, so the document at a place on it never changes).
// A document that cannot be compiled throws each time it is asked for, as it did.
const kept = new Map<string, ReturnType<typeof compile>>()
function compiled(key: string, doc: Parameters<typeof compile>[0]): ReturnType<typeof compile> {
  let building = kept.get(key)
  if (!building) {
    building = compile(doc)
    kept.set(key, building)
    // only the last two are ever asked for again
    if (kept.size > 4) kept.delete(kept.keys().next().value!)
  }
  return building
}

describe.skipIf(have.length === 0)("the model's map of what an edit makes stale, over the saved bench runs", () => {
  it("announces every product that differs between two full compiles, for every transaction the shadow commits while following the runs", async () => {
    const seen = new Set<string>()
    let transactions = 0
    let withChange = 0
    let products = 0
    let notCompiled = 0
    let members = 0
    const misses: string[] = []
    for await (const r of replayRuns(have)) {
      if (seen.has(r.trace)) continue
      seen.add(r.trace)
      kept.clear()
      let shadow = startShadow(r.start)
      if (!shadow) continue
      for (const step of r.steps) {
        const res = shadowStep(shadow, step.before, step.commands, step.after, { origin: "replay", at: "2026-01-01T00:00:00.000Z" })
        const next = res.shadow
        // A house the shadow made again from the live one is a new history; only the transactions committed on the same history are compared.
        if (next && next.history.base === shadow.history.base) {
          for (let seq = shadow.history.entries.length + 1; seq <= next.history.entries.length; seq++) {
            const prev = docAt(next.history, seq - 1)
            const doc = docAt(next.history, seq)
            let changed: Set<string>
            try {
              changed = changedKeys(compiled(`${next.history.base}#${seq - 1}`, prev), compiled(`${next.history.base}#${seq}`, doc))
            } catch {
              notCompiled++
              continue
            }
            transactions++
            if (changed.size > 0) withChange++
            products += changed.size
            const announced = invalidated(doc, prev, next.history.entries[seq - 1]!.patch)
            // Posts and beams (v1.4) are held to the inputs `memberInputs` states.
            const moved = changedMembers(prev, doc)
            members += moved.size
            const lostMembers = [...moved].filter((k) => !announced.has(k))
            if (lostMembers.length > 0) misses.push(`${r.scenario} entry ${seq}: members ${lostMembers.join(", ")}`)
            const compilerDirty = dirtyKeys(doc, prev, next.history.entries[seq - 1]!.patch)
            for (const key of compilerProducts) if (changed.has(key) && !compilerDirty.has(key)) misses.push(`${r.scenario} entry ${seq}: ${key}`)
            const lost = missed(new Set([...changed].filter((k) => !compilerProducts.has(k))), announced)
            if (lost.length > 0) misses.push(`${r.scenario} entry ${seq}: ${lost.join(", ")}`)
          }
        }
        shadow = next
        if (!shadow) break
      }
    }
    console.log(`invalidation replay: ${seen.size} traces, ${transactions} transactions, ${withChange} changed at least one product (${products} changed products in all), ${members} changed member products, ${notCompiled} not compiled; ${misses.length} with a miss`)
    expect(misses).toEqual([])
    expect(transactions).toBeGreaterThan(50)
  }, 2_400_000)
})
