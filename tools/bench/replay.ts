/**
 * Rebuild the house at each user turn from a saved trace.
 * The model is not called. Each recorded action is applied in order, and the
 * house is copied at the moment a person's message arrives, before that
 * turn's actions.
 */
import { readFileSync } from "node:fs"
import { HeadlessExecutor } from "@/agent/executor/headless-executor"
import type { HouseModel } from "@/core/model/types"

interface TraceEvent {
  type?: string
  tool?: string
  args?: unknown
  item?: { type?: string; parts?: { text?: string }[] }
}

export async function housesBeforeTurns(initial: HouseModel, eventsPath: string): Promise<HouseModel[]> {
  const executor = new HeadlessExecutor({ model: structuredClone(initial) })
  const before: HouseModel[] = []
  for (const line of readFileSync(eventsPath, "utf8").split("\n")) {
    if (!line.trim()) continue
    let event: TraceEvent
    try {
      event = JSON.parse(line) as TraceEvent
    } catch {
      continue
    }
    if (event.type === "item.started" && event.item?.type === "userMessage") {
      const text = (event.item.parts ?? []).map((part) => part.text ?? "").join("").trim()
      if (text) before.push(structuredClone(executor.model))
      continue
    }
    if (event.type === "tool.call" && event.tool) {
      try {
        await executor.run(event.tool, event.args ?? {})
      } catch {
        // A refused action throws before the house is replaced. The live run recorded that and carried on.
      }
    }
  }
  return before
}
