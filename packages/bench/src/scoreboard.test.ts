import { describe, expect, it } from "vitest"
import { claimedDone, measurements, type MeasuredScenario } from "./scoreboard"

const result = (): MeasuredScenario => ({
  id: "a",
  suite: "edit",
  outcome: "completed",
  taskScore: 0.5,
  model: "test",
  effort: "low",
  validation: { blockingIntroduced: 2, blockingFinal: 9 },
  toolCalls: [],
  turns: [{ wallMs: 1000, modelCalls: 2, usageAvailable: true, roundsAvailable: true }],
  totals: { usage: { inputTokens: 80, outputTokens: 20 } },
})

describe("scoreboard", () => {
  it("keeps baseline damage distinct from introduced blocking, and no-ops exclude reads", () => {
    const r = result()
    r.falseDone = true
    r.toolCalls = [
      { tool: "read", errorClass: "none", mutated: false },
      { tool: "edit", errorClass: "none", mutated: false, mutationAttempt: true },
      { tool: "edit", errorClass: "execution", mutated: true, mutationAttempt: true },
    ]
    const s = measurements([r])
    expect(s.noOpRate).toBe(0.5)
    expect(s.failedActionRate).toBe(1 / 3)
    expect(s.blockingIntroduced).toBe(2)
    expect(s.falseDone).toBe(1)
    expect(s.roundsPerMessage).toBe(2)
    expect(s.outputTokensPerScenario).toBe(20)
  })

  it("treats missing provider telemetry as unavailable rather than a zero-token success", () => {
    const r = result()
    r.turns[0]!.usageAvailable = false
    r.turns[0]!.roundsAvailable = false
    const s = measurements([r])
    expect(s.inputTokensPerScenario).toBeNull()
    expect(s.roundsPerMessage).toBeNull()
  })

  it("excludes explicit unfinished statements from done claims", () => {
    expect(claimedDone("Done — I added the bedroom.")).toBe(true)
    expect(claimedDone("I have added the room, but remaining issues need attention.")).toBe(false)
    expect(claimedDone("The work is not done.")).toBe(false)
    expect(claimedDone("Done, but the design is still incomplete.")).toBe(false)
  })

  it("does not treat an explicitly unfinished design as a false done", () => {
    expect(claimedDone("I’ve added the rooms. It is not yet a usable finished design.")).toBe(false)
    expect(claimedDone("I’ve added a supply register. It is not yet connected to a heating system. The bathroom still needs a workable arrangement.")).toBe(false)
    expect(claimedDone("I’ve added the kitchen. The concept still needs work before it is usable.")).toBe(false)
  })
})
