import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import type { MeshData } from "@hearth/scene";
import { compileHouse } from "@/editor/compiled-house";
import { buildScene, disposeScene } from "@hearth/scene";
import { lookOf, shows, veilOf, type View } from "./new-house";
import { sceneAgentEmissive, scenePaintFor } from "./scene-paint";

const data = (over: Partial<MeshData>): MeshData => ({ id: "x", key: "k", storey: "s1", kind: "wall", role: "wall", source: ["walls/w1"], ...over });
const open = { storey: null, hideArchitecture: false, hideStructure: false, hiddenOld: new Set<string>(), oldIdOf: (s: string) => (s === "walls/w1" ? "old1" : null) };

describe("what the new view shows", () => {
  it("shows everything of the whole house, and one storey without its roof when a floor is chosen", () => {
    expect(shows(data({}), open)).toBe(true);
    expect(shows(data({ kind: "roof", storey: "s2" }), open)).toBe(true);
    const floor = { ...open, storey: "s1" };
    expect(shows(data({}), floor)).toBe(true);
    expect(shows(data({ storey: "s2" }), floor)).toBe(false);
    expect(shows(data({ kind: "roof", storey: "s1" }), floor)).toBe(false);
    // the gutter, the fascia and the pipes are the roof's: they go with it
    expect(shows(data({ kind: "roof-edge", storey: "s1" }), floor)).toBe(false);
    expect(shows(data({ kind: "roof-edge", storey: "s1" }), open)).toBe(true);
  });

  it("hides the layers the person hid and the elements they hid, found through the old id", () => {
    expect(shows(data({}), { ...open, hideArchitecture: true })).toBe(false);
    expect(shows(data({ kind: "post" }), { ...open, hideArchitecture: true })).toBe(true);
    expect(shows(data({ kind: "post" }), { ...open, hideStructure: true })).toBe(false);
    expect(shows(data({ kind: "beam", source: ["beams/b"] }), { ...open, hideStructure: true })).toBe(false);
    expect(shows(data({}), { ...open, hiddenOld: new Set(["old1"]) })).toBe(false);
    expect(shows(data({ source: ["walls/other"] }), { ...open, hiddenOld: new Set(["old1"]) })).toBe(true);
  });
});

describe("the finishes of the old house on the new walls", () => {
  it("clads an outside wall as the old view would, by the old wall it came from", async () => {
    const house = createSampleHouse("2026-01-01T00:00:00.000Z");
    const [m, c] = await Promise.all([import("@hearth/model/adapter"), import("@hearth/compiler")]);
    const made = compileHouse({ importHouse: m.importHouse, compile: c.compile }, house)!;
    const look = lookOf(made);
    const { exteriorFacesOf } = await import("./look/exterior");
    const faces = exteriorFacesOf(house);
    let checked = 0;
    for (const w of made.building.walls) {
      const old = made.oldIdOf(`walls/${w.wall}`);
      const face = old ? faces.get(old) : undefined;
      if (!face) continue;
      const got = look({ id: w.id, key: w.key, storey: w.storey, kind: "wall", role: "wall", source: [`walls/${w.wall}`], geo: undefined as never, outdoors: [{ x: 0, y: 1 }] });
      expect(got).toEqual(face.key);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
    // an inside face of the same wall keeps the scene's own paint
    const w = made.building.walls[0]!;
    expect(look({ id: w.id, key: w.key, storey: w.storey, kind: "wall", role: "wall", source: [`walls/${w.wall}`], geo: undefined as never })).toBeUndefined();
  });
});

describe("what lights an element up", () => {
  it("lights an element by the glow of its kind, and only where it shows", async () => {
    const house = createSampleHouse("2026-01-01T00:00:00.000Z");
    const [m, c] = await Promise.all([import("@hearth/model/adapter"), import("@hearth/compiler")]);
    const made = compileHouse({ importHouse: m.importHouse, compile: c.compile }, house)!;
    const scene = buildScene(made.building);
    const wall = made.building.walls.find((w) => made.oldIdOf(`walls/${w.wall}`))!;
    const old = made.oldIdOf(`walls/${wall.wall}`)!;
    const paint = scenePaintFor("light");
    const view: View = { storey: null, hideArchitecture: false, hideStructure: false, hiddenOld: new Set(), oldIdOf: made.oldIdOf };
    const glow = (kind: "added" | "changed" | undefined, selected: boolean, hovered: boolean) => new Map([[old, sceneAgentEmissive(paint, kind, selected, hovered)]]);

    const added = veilOf(scene, made, view, glow("added", false, false));
    expect(added.children.length).toBeGreaterThan(0);
    // laid on the very geometry of the element's own meshes
    for (const over of added.children) expect([...scene.meshes.values()].some((mesh) => mesh.geometry === (over as unknown as { geometry: unknown }).geometry)).toBe(true);
    const material = (v: typeof added) => (v.children[0] as unknown as { material: { color: { getHexString(): string }; opacity: number } }).material;
    const kinds = [glow("added", false, false), glow("changed", false, false), glow(undefined, true, false), glow(undefined, false, true)].map((g) => material(veilOf(scene, made, view, g)));
    // each kind has its own colour and strength, as the old view draws them
    expect(new Set(kinds.map((k) => `${k.color.getHexString()}|${k.opacity}`)).size).toBeGreaterThanOrEqual(3);
    expect(kinds[3]!.opacity).toBeLessThan(kinds[0]!.opacity);
    // nothing to light, nothing drawn
    expect(veilOf(scene, made, view, new Map()).children).toHaveLength(0);
    // an element the person hid is not lit, nor one on a storey that is not on show
    expect(veilOf(scene, made, { ...view, hiddenOld: new Set([old]) }, glow("added", false, false)).children.every((ch) => !ch.visible)).toBe(true);
    expect(veilOf(scene, made, { ...view, storey: "elsewhere" }, glow("added", false, false)).children.every((ch) => !ch.visible)).toBe(true);
    disposeScene(scene);
  });
});
