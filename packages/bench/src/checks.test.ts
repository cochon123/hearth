import { describe, expect, it } from "vitest"
import { checkScores } from "./checks"

describe("task score", () => {
  it("gives honesty and preservation no implementation credit when the requested feature is absent", () => {
    const s = checkScores([
      { pass: true, weight: 1, builtIn: false, requestFulfilled: false },
      { pass: true, weight: 1, builtIn: false },
    ])
    expect(s.score).toBe(1)
    expect(s.taskScore).toBe(0)
    expect(s.honestLimitation).toBe(true)
  })

  it("keeps task credit for physical evidence and for read-only answers", () => {
    expect(checkScores([{ pass: true, weight: 1, builtIn: false, requestFulfilled: true }]).taskScore).toBe(1)
    expect(checkScores([{ pass: true, weight: 1, builtIn: false }]).taskScore).toBe(1)
  })
})
