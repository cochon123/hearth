import { describe, expect, it } from "vitest"
import { loadSuites } from "./run-bench"
import { evaluateChecks } from "./runner"
import { loadStartHouse } from "./houses"
import type { HouseModel } from "@/core/model/types"
import type { CheckContext, Scenario } from "./types"

function context(scenario: Scenario, before: HouseModel, final: HouseModel, recorded: boolean): CheckContext {
  const initial = loadStartHouse(scenario.start)
  return {
    scenario,
    initial,
    final,
    replies: scenario.turns.map(() => "Done."),
    finalReply: "Done.",
    allReplies: "Done.",
    toolCalls: [],
    turns: [],
    issuesInitial: [],
    issuesFinal: [],
    diff: { addedIds: [], changedIds: [], removedIds: [] },
    beforeTurn: recorded ? scenario.turns.map(() => before) : undefined,
  }
}

describe("bedrooms are judged from the moment they were protected", () => {
  it("keeps a bedroom that was already smaller before the instruction", async () => {
    const scenario = (await loadSuites()).flatMap((suite) => suite.scenarios).find((item) => item.id === "multi-turn.just-added")!
    const before = loadStartHouse(scenario.start)
    const room = before.elements.room_bed2
    expect(room?.kind).toBe("room")
    if (room?.kind === "room") {
      room.polygon = [
        { x: 6000, y: 6090 },
        { x: 8200, y: 6090 },
        { x: 8200, y: 9000 },
        { x: 6000, y: 9000 },
      ]
    }
    const scored = await evaluateChecks(scenario, context(scenario, before, structuredClone(before), true), "completed")
    expect(scored.checks.find((check) => check.id === "bedrooms-left")?.pass).toBe(true)
  })

  it("fails when a bedroom window moves after the instruction", async () => {
    const scenario = (await loadSuites()).flatMap((suite) => suite.scenarios).find((item) => item.id === "multi-turn.just-added")!
    const before = loadStartHouse(scenario.start)
    const final = structuredClone(before)
    const win = final.elements.win_bed1
    expect(win?.kind).toBe("window")
    if (win && "offsetMm" in win) win.offsetMm = 3100
    const scored = await evaluateChecks(scenario, context(scenario, before, final, true), "completed")
    const check = scored.checks.find((item) => item.id === "bedrooms-left")
    expect(check?.pass).toBe(false)
    expect(check?.detail).toMatch(/openings/)
  })

  it("does not treat the original house as the moment of the instruction", async () => {
    const scenario = (await loadSuites()).flatMap((suite) => suite.scenarios).find((item) => item.id === "multi-turn.just-added")!
    const house = loadStartHouse(scenario.start)
    const scored = await evaluateChecks(scenario, context(scenario, house, house, false), "completed")
    expect(scored.checks.find((check) => check.id === "bedrooms-left")?.pass).toBe(false)
  })
})
