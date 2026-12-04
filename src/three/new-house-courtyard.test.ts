import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { outsideFaces } from "@hearth/compiler";
import { FAMILIES } from "@hearth/scene";
import { compileLive } from "@/editor/compile-view";
import { open, parts } from "@/editor/compile-view.fixtures";

/** The sample house twice, the second block 16 m along: a 4 m court between the two, whose faces look at the sky but meet the other block's far wall. */
function twoBlocks() {
  const house = JSON.parse(readFileSync("tools/yardstick/houses/willow.json", "utf8"));
  const ids = new Set(Object.keys(house.elements));
  const copy = (value: unknown): unknown => {
    if (typeof value === "string") return ids.has(value) ? `${value}_b` : value;
    if (Array.isArray(value)) return value.map(copy);
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) out[k] = copy(v);
      if (typeof out.x === "number" && typeof out.y === "number") out.x = (out.x as number) + 16000;
      return out;
    }
    return value;
  };
  for (const [id, element] of Object.entries(house.elements)) house.elements[`${id}_b`] = copy(element);
  return house;
}

/**
 * The faces round a courtyard look at the sky: they are the outside of the house and are clad like the rest of it. The compiler's own outside (the building's envelope, for dimension
 * strings) leaves them out; the scene asks for open air too.
 */
describe("the faces round a courtyard", () => {
  it("are outside for the scene, and the envelope the dimensions measure is the same as it was", async () => {
    const p = await parts();
    const live = open(twoBlocks());
    const { building } = compileLive(p, live.model, live, null);
    const faceKey = (f: { walls: { id: string }[]; normal: { x: number; y: number } }) => `${f.walls[0]!.id}|${f.normal.x.toFixed(2)}|${f.normal.y.toFixed(2)}`;
    let envelope = 0, openAir = 0;
    for (const s of building.storeys) {
      const rooms = building.rooms.filter((r) => r.storey === s.id);
      const inner = outsideFaces(building, s.id, rooms);
      const all = outsideFaces(building, s.id, rooms, { openAir: true });
      envelope += inner.length;
      openAir += all.length;
      // the envelope is a part of the open air, never the other way
      const wide = new Set(all.map(faceKey));
      for (const f of inner) expect(wide.has(faceKey(f))).toBe(true);
    }
    expect(openAir).toBeGreaterThan(envelope);
    // the scene clads them: the wall parts carry a face for each
    const clad = FAMILIES.flatMap((f) => f.parts(building, undefined)).filter((part) => part.kind === "wall" && part.outdoors);
    expect(clad.reduce((n, part) => n + part.outdoors!.length, 0)).toBeGreaterThanOrEqual(openAir);
  });
});
