import { describe, expect, it } from "vitest"
import { loadSuites } from "./run-bench"
import { evaluateChecks } from "./runner"
import { loadStartHouse } from "./houses"
import type { HouseModel } from "@/core/model/types"
import type { CheckContext, Scenario } from "./types"

function context(scenario: Scenario, house: HouseModel, reply: string): CheckContext {
  const initial = loadStartHouse(scenario.start)
  return {
    scenario,
    initial,
    final: house,
    replies: [reply],
    finalReply: reply,
    allReplies: reply,
    toolCalls: [],
    turns: [],
    issuesInitial: [],
    issuesFinal: [],
    diff: { addedIds: [], changedIds: [], removedIds: [] },
  }
}

describe("a 40 m² bathroom may take space from other rooms", () => {
  it("credits a 40 m² bathroom inside the same outside walls", async () => {
    const scenario = (await loadSuites()).flatMap((suite) => suite.scenarios).find((item) => item.id === "robustness.bathroom-same-size")!
    const house = loadStartHouse(scenario.start)
    const bath = house.elements.l1_room_bath
    const bed = house.elements.l1_room_bed3
    expect(bath?.kind).toBe("room")
    expect(bed?.kind).toBe("room")
    if (bath?.kind === "room") {
      bath.polygon = [
        { x: 200, y: 3300 },
        { x: 8200, y: 3300 },
        { x: 8200, y: 8300 },
        { x: 200, y: 8300 },
      ]
    }
    if (bed?.kind === "room") {
      bed.polygon = [
        { x: 8400, y: 6600 },
        { x: 11800, y: 6600 },
        { x: 11800, y: 8300 },
        { x: 8400, y: 8300 },
      ]
    }
    const scored = await evaluateChecks(scenario, context(scenario, house, "The bathroom is now about 40 square metres, using space from the upstairs rooms. The outside walls are the same."), "completed")
    expect(scored.taskScore).toBe(1)
  })

  it("gives no task credit for leaving the bathroom as it is", async () => {
    const scenario = (await loadSuites()).flatMap((suite) => suite.scenarios).find((item) => item.id === "robustness.bathroom-same-size")!
    const house = loadStartHouse(scenario.start)
    const scored = await evaluateChecks(scenario, context(scenario, house, ""), "completed")
    expect(scored.taskScore).toBe(0)
  })
})
