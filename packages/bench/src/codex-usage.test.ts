import { describe, expect, it } from "vitest"
import { codexMeasurements } from "./codex-usage"

describe("codex usage", () => {
  it("does not count title usage or a duplicated usage update as house inference", () => {
    const use = {
      protocol: "codex",
      method: "thread/tokenUsage/updated",
      params: { threadId: "house", turnId: "turn", tokenUsage: { total: { totalTokens: 13 }, last: { inputTokens: 10, outputTokens: 3 } } },
    }
    const r = codexMeasurements(
      [
        { type: "thread.started", codexThreadId: "house" },
        { type: "turn.started", codexTurnId: "turn" },
        use,
        use,
        { ...use, params: { ...use.params, threadId: "title" } },
      ],
      [{ continuations: 0, modelCalls: 0, peakInputTokens: 0, usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 } }],
    )
    expect(r.valid).toBe(true)
    expect(r.measured[0]!.modelCalls).toBe(1)
    expect(r.measured[0]!.usage.inputTokens).toBe(10)
  })
})
