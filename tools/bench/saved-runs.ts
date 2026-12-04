/**
 * Saved bench runs, read back: the scenarios of every suite, the calls a run made in order, and the house it started from. Shared by the replays in this folder; no model is called.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { loadStartHouse } from "./houses"
import type { HouseModel } from "@/core/model/types"
import type { Scenario, Suite } from "./types"

export interface SavedCall {
  tool: string
  args: unknown
  ok: boolean
  continuation: boolean
}

export async function loadScenarios(): Promise<Map<string, Scenario>> {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "suites")
  const out = new Map<string, Scenario>()
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("_"))) {
    const mod = (await import(pathToFileURL(path.join(dir, file)).href)) as { default?: Suite; suite?: Suite }
    for (const scenario of (mod.default ?? mod.suite)?.scenarios ?? []) out.set(scenario.id, scenario)
  }
  return out
}

/** The calls of one saved scenario, in order, with whether each worked and whether it began a new pass. */
export function savedCalls(dir: string, id: string): SavedCall[] {
  const events = readFileSync(path.join(dir, `${id}.events.jsonl`), "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>]
      } catch {
        return []
      }
    })
  const records = (JSON.parse(readFileSync(path.join(dir, `${id}.json`), "utf8")) as { toolCalls: { tool: string; ok: boolean; continuation: boolean }[] }).toolCalls
  const done = events.filter((e) => e.type === "item.completed" && (e.item as { type?: string })?.type === "toolCall").map((e) => e.item as { tool: string; args: unknown; status: string })
  const calls: SavedCall[] = []
  let at = 0
  for (const item of done) {
    // The result record has one row per call, in the same order; its name is the same up to a note in brackets.
    while (at < records.length && records[at]!.tool.split(" ")[0] !== item.tool) at += 1
    const record = records[at]
    at += 1
    calls.push({ tool: item.tool, args: item.args, ok: record?.ok ?? item.status === "completed", continuation: record?.continuation ?? false })
  }
  return calls
}

/**
 * The house the run started from. An empty house is made with a fresh random storey id every time, and the model
 * wrote that id into its calls, so the replay gives the empty house the storey id the saved run ended with.
 */
export function startOf(dir: string, id: string, scenario: Scenario): HouseModel {
  const house = loadStartHouse(scenario.start)
  if (scenario.start !== "empty") return house
  const saved = path.join(dir, `${id}.house.json`)
  if (!existsSync(saved)) return house
  const final = JSON.parse(readFileSync(saved, "utf8")) as HouseModel
  const first = [...final.levels].sort((a, b) => a.order - b.order)[0]
  if (first && house.levels[0]) house.levels[0] = { ...house.levels[0], id: first.id }
  return house
}

