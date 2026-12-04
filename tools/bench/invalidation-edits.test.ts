import { describe, expect, it } from "vitest"
import { commit, invalidated } from "@hearth/model"
import { changedKeys, compile, dirtyKeys } from "../../packages/compiler/src/index"
import { loadHouse } from "../../packages/compiler/src/houses"
import { EDITS } from "../../packages/compiler/scripts/edits"

const compilerProducts = new Set(["plumbing/building", "structure/building", "members/building", "electrical/building",
  "placements/building", "hvac/building", "routes/building", "finishes/building"])

// A changed `faces/<storey>` is covered by `faces/<storey>` or by `labels/<storey>` (the compiler keeps the names of the rooms in the one product; the model announces them apart).
const missed = (changed: ReadonlySet<string>, announced: ReadonlySet<string>): string[] =>
  [...changed].filter((k) => !announced.has(k) && !(k.startsWith("faces/") && announced.has(`labels/${k.slice("faces/".length)}`)))

// The compiler's thirteen real edits on the slice houses, against the model's own map (not the compiler's widening of it).
describe("the model's map announces everything the compiler's thirteen edits change", () => {
  for (const e of EDITS) {
    it(`${e.name}: nothing changed is missing from the model's own map`, () => {
      const before = loadHouse(e.house)
      const r = commit(before, e.tx(before))
      expect(r.ok, JSON.stringify(!r.ok && r.reasons)).toBe(true)
      if (!r.ok) return
      const changed = changedKeys(compile(before.head), compile(r.history.head))
      const announced = invalidated(r.history.head, before.head, r.entry.patch)
      for (const k of e.mustChange ?? []) {
        expect(changed.has(k), `${k} should change`).toBe(true)
        expect(announced.has(k), `${k} should be announced`).toBe(true)
      }
      for (const key of compilerProducts) if (changed.has(key)) expect(dirtyKeys(r.history.head, before.head, r.entry.patch).has(key)).toBe(true)
      expect(missed(new Set([...changed].filter((k) => !compilerProducts.has(k))), announced), "changed geometry but not announced").toEqual([])
    })
  }
})
