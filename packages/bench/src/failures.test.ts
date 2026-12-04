import { describe, expect, it } from "vitest"
import { failures, type FailureScenario } from "./failures"

const result = (): FailureScenario => ({
  id: "edit.test",
  suite: "edit",
  outcome: "completed",
  replies: ["I added it."],
  validation: { blockingIntroduced: 0, introducedCodes: [] },
  checks: [],
  toolCalls: [],
})

describe("failure kinds", () => {
  it("keeps incomplete work and new damage separate", () => {
    const r = result()
    r.checks = [{ id: "size", pass: false, builtIn: false, detail: "still 10 m²" }]
    expect(failures(r).map((f) => f.kind)).toEqual(["Stopped with an incomplete requested result"])
    r.validation = { blockingIntroduced: 2, introducedCodes: ["egress"] }
    r.falseDone = true
    r.falseDoneEvidence = [{ turn: 1, reply: "Done", blocking: 2 }]
    expect(failures(r)).toHaveLength(3)
  })

  it("never counts a read as a silent no-op, and gives identical repeated reads their own evidence", () => {
    const r = result()
    const read = { tool: "inspect", args: "{}", result: "same", errorClass: "none" as const, mutated: false, turn: 1, continuation: false }
    r.toolCalls = [read, read, read]
    expect(failures(r).map((f) => f.kind)).toEqual(["Repeated identical observations without change"])
    r.toolCalls = [{ ...read, tool: "edit", mutationAttempt: true }]
    expect(failures(r).map((f) => f.kind)).toEqual(["Successful action that changed nothing"])
  })
})
