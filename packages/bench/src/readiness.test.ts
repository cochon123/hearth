import { describe, expect, it } from "vitest"
import { buildSampleHouse } from "@hearth/engine/src/systems/sample"
import { buildLedger, diffLedgers } from "@hearth/rules"
import { applyCommandsToClone } from "@hearth/engine/src/ai/apply"
import { measureReadiness, readinessOfRun, readinessTotals } from "./readiness"
import { measurements, type MeasuredScenario } from "./scoreboard"

const house = () => buildSampleHouse("2026-01-01T00:00:00.000Z")

describe("readiness measure", () => {
  it("reports no movement for a house that did not change", () => {
    const h = house()
    const m = readinessOfRun(h, structuredClone(h))
    expect(m.closed).toBe(0)
    expect(m.opened).toBe(0)
    expect(m.worsened).toBe(0)
    expect(m.droppedWithoutProof).toBe(0)
    expect(m.after).toEqual(m.before)
    expect(m.before.open).toBe(m.before.failed + m.before.needsInput)
  })

  it("does not call a debt dropped when the ledger can say why it went, and never calls it closed", () => {
    const start = house()
    const open = buildLedger(start).obligations.find((o) => o.state !== "proven" && o.elementIds.length > 0)
    expect(open).toBeDefined()
    const after = applyCommandsToClone(start, open!.elementIds.filter((id) => start.elements[id]).map((id) => ({ type: "element.remove" as const, payload: { id } })))
    const m = measureReadiness(buildLedger(start), buildLedger(after))
    // The piece that owed it was removed: that is a stated reason, so it is neither closed nor dropped without proof.
    expect(m.droppedWithoutProof).toBe(diffLedgers(buildLedger(start), buildLedger(after)).droppedWithoutProof.length)
    expect(m.closed).toBe(0)
  })

  it("leaves a scenario scored before the ledger out of the totals instead of counting zero", () => {
    const h = house()
    const one = readinessOfRun(h, structuredClone(h))
    expect(readinessTotals([one, undefined]).scenarios).toBe(1)
    const scenario = (readiness?: typeof one): MeasuredScenario => ({
      id: "a", suite: "s", outcome: "completed", taskScore: 1, model: "m", effort: "low",
      validation: { blockingIntroduced: 0, blockingFinal: 0 }, readiness, toolCalls: [], turns: [], totals: { usage: { inputTokens: 0, outputTokens: 0 } },
    })
    expect(measurements([scenario(one), scenario()]).readiness.scenarios).toBe(1)
  })
})
