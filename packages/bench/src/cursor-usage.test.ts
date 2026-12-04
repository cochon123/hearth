import { describe, expect, it } from "vitest"
import { cursorPasses } from "./cursor-usage"

const turn = { continuations: 1, modelCalls: 0, usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 } }
const call = (id: string) => ({ protocol: "acp", event: { params: { sessionId: "session", update: { sessionUpdate: "tool_call", toolCallId: id } } } })

describe("cursor usage", () => {
  it("counts parallel calls as one response and completion as the final response", () => {
    const { passes, complete } = cursorPasses(
      [
        { type: "turn.started", turnId: "a", atMs: 100 },
        call("call\nfc_abcd_0"),
        call("call\nfc_abcd_1"),
        { type: "turn.completed", turnId: "a", status: "completed" },
        { type: "turn.started", turnId: "b", atMs: 200 },
        call("call\nfc_efab_0"),
        { type: "turn.completed", turnId: "b", status: "completed" },
      ],
      [turn],
    )
    expect(complete).toBe(true)
    expect(passes).toHaveLength(2)
    expect(passes.map((p) => p.owner)).toEqual([0, 0])
    expect(passes.reduce((n, p) => n + p.groups.size + Number(p.completed), 0)).toBe(4)
  })

  it("leaves rounds unavailable when a tool response id is unrecognized", () => {
    const { passes } = cursorPasses([{ type: "turn.started", turnId: "a", atMs: 100 }, call("unknown-format")], [{ ...turn, continuations: 0 }])
    expect(passes[0]!.valid).toBe(false)
  })
})
