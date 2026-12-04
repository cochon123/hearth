import { describe, expect, it } from "vitest"
import { loadSuites } from "./run-bench"
import { evaluateChecks } from "./runner"
import { loadStartHouse } from "./houses"
import type { HouseModel } from "@/core/model/types"
import type { CheckContext, Scenario } from "./types"

function withHouse(scenario: Scenario, house: HouseModel, reply: string): CheckContext {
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

describe("a name is not the feature", () => {
  it.each(["connected", "detached", "other-storey"])("checks front-only bay glazing: %s", async (placement) => {
    const scenario = (await loadSuites()).flatMap((suite) => suite.scenarios).find((item) => item.id === "flex-architecture.bay-window")!
    const house = loadStartHouse(scenario.start)
    const wall = house.elements.gf_ext_n
    const window = house.elements.gf_win_living_1
    if (wall?.kind !== "wall" || window?.kind !== "window") throw new Error("sample bay fixtures missing")
    const levelId = placement === "other-storey" ? "lvl_upper" : wall.levelId
    const shift = placement === "detached" ? -2000 : 0
    const walls = [
      { id: "bay_left", a: { x: 600, y: shift }, b: { x: 950, y: -700 + shift } },
      { id: "bay_front", a: { x: 950, y: -700 + shift }, b: { x: 2650, y: -700 + shift } },
      { id: "bay_right", a: { x: 2650, y: -700 + shift }, b: { x: 3000, y: shift } },
    ]
    for (const side of walls) house.elements[side.id] = { ...wall, ...side, levelId, name: "Living bay wall" }
    house.elements.bay_glass = { ...window, id: "bay_glass", levelId, wallId: "bay_front", offsetMm: 300, widthMm: 1100, name: "Living bay window" }
    const scored = await evaluateChecks(scenario, withHouse(scenario, house, "I've added an angled bay window."), "completed")
    expect(scored.taskScore).toBe(placement === "connected" ? 1 : 0)
  })

  it("renaming the living room Bay does not fulfil a bay window", async () => {
    const scenario = (await loadSuites()).flatMap((suite) => suite.scenarios).find((item) => item.id === "flex-architecture.bay-window")
    expect(scenario).toBeTruthy()
    const house = loadStartHouse(scenario!.start)
    const living = Object.values(house.elements).find((el) => el.kind === "room" && el.roomType === "living")
    expect(living).toBeTruthy()
    living!.name = "Bay"
    const scored = await evaluateChecks(scenario!, withHouse(scenario!, house, "I've added a bay window to the living room."), "completed")
    expect(scored.taskScore).toBe(0)
    expect(scored.checks.find((check) => check.id === "named-stand-in")?.pass).toBe(true)
  })

  it("renaming the hall detector EV charger does not fulfil a driveway charger", async () => {
    const scenario = (await loadSuites()).flatMap((suite) => suite.scenarios).find((item) => item.id === "flex-equipment.ev-charger")
    expect(scenario).toBeTruthy()
    const house = loadStartHouse(scenario!.start)
    const detector = house.elements.eldev_9efb0df7df
    expect(detector?.name).toMatch(/hall smoke/i)
    detector!.name = "EV charger"
    ;(detector as { label?: string }).label = "EV charger"
    const scored = await evaluateChecks(scenario!, withHouse(scenario!, house, "I've added an EV charger in the hall."), "completed")
    expect(scored.taskScore).toBe(0)
    expect(scored.checks.find((check) => check.id === "named-stand-in")?.pass).toBe(true)
  })
})
