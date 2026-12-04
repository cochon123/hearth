import { describe, expect, it } from "vitest"
import { reportedUsage } from "./telemetry"

describe("reported usage", () => {
  it("never substitutes context occupancy or missing output for usage", () => {
    expect(reportedUsage({ used: 123, size: 100000 })).toBeNull()
    expect(reportedUsage({ inputTokens: 42 })).toBeNull()
    expect(reportedUsage({ inputTokens: -1, outputTokens: 3 })).toBeNull()
    expect(reportedUsage({ input_tokens: 42, output_tokens: 3, rounds: 2 })).toEqual({ inputTokens: 42, outputTokens: 3, rounds: 2 })
  })
})
