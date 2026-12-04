import { describe, expect, it, vi } from "vitest";

// random edits compiled twice and drawn twice at every step: slower than the root configuration's 5 s on a busy machine
vi.setConfig({ testTimeout: 120_000 });
import { compile, compileFull, type ResolvedBuilding } from "@hearth/compiler";
import { loadHouse, SLICE_HOUSES, structureHouse } from "@hearth/compiler/testing";
import { OPENING } from "@hearth/look";
import { buildScene, describeScene, sceneStats, updateScene, type Scene } from "./index";

/** The volume a mesh encloses, by the divergence theorem: positive when its triangles wind the way their normals face, whatever the origin. */
function volume(scene: Scene, id: string): number {
  const p = scene.meshes.get(id)!.geometry.getAttribute("position");
  let v = 0;
  for (let i = 0; i < p.count; i += 3) {
    const a = [p.getX(i), p.getY(i), p.getZ(i)] as const;
    const b = [p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)] as const;
    const c = [p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)] as const;
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}
const ringArea = (r: readonly { x: number; y: number }[]) => Math.abs(r.reduce((n, a, i) => n + a.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * a.y, 0)) / 2;
/** tenths squared to metres squared, tenths to metres */
const M2 = 1e-8;
const M = 1e-4;

describe("a scene of the slice houses", () => {
  for (const name of SLICE_HOUSES) {
    const b = compile(loadHouse(name).head);
    const scene = buildScene(b);
    it(`${name}: a mesh for every wall, cap, crown, floor, roof and stair, each with the id of its product and its document entities`, () => {
      const ids = new Set(scene.meshes.keys());
      expect(ids.size).toBe(scene.meshes.size);
      for (const w of b.walls) {
        expect(ids.has(w.id), w.id).toBe(true);
        const d = scene.meshes.get(w.id)!.userData;
        expect(d.key).toBe(`solid/${w.wall}`);
        expect(d.source).toContain(`walls/${w.wall}`);
      }
      for (const list of [b.joins, b.crowns, b.floors, b.roofs, b.stairs]) for (const p of list) expect(ids.has(p.id), p.id).toBe(true);
      // the windows and the doors with a leaf
      for (const w of b.walls) for (const o of w.openings) if (o.kind === "window") expect(scene.meshes.get(`opening/${o.id}`)?.userData.role).toBe("glass");
      // labels and rooms have no mesh in model mode
      expect(b.rooms.some((r) => ids.has(r.id))).toBe(false);
      const stats = sceneStats(scene);
      expect(stats.triangles).toBeGreaterThan(100);
      expect(stats.meshes).toBe(ids.size);
    });

    it(`${name}: every mesh is a closed solid facing out: the volume it encloses is what its product's outline and height say`, () => {
      for (const w of b.walls) {
        const want = w.pieces.reduce((n, p) => n + ringArea(p.ring) * (p.z1 - p.z0), 0) * M2 * M;
        expect(volume(scene, w.id) / want, w.id).toBeCloseTo(1, 4);
      }
      for (const f of b.floors) {
        const want = (ringArea(f.outer) - f.holes.reduce((n, h) => n + ringArea(h), 0)) * (f.z1 - f.z0) * M2 * M;
        // the slab is two parts, the floor and its edge: the volume of the two together
        expect((volume(scene, f.id) + volume(scene, `${f.id}/edge`)) / want, f.id).toBeCloseTo(1, 4);
      }
      for (const c of b.joins) expect(volume(scene, c.id) / (ringArea(c.ring) * (c.z1 - c.z0) * M2 * M), c.id).toBeCloseTo(1, 4);
      for (const r of b.roofs) expect(volume(scene, r.id), r.id).toBeGreaterThan(0);
      for (const s of b.stairs) expect(volume(scene, s.id), s.id).toBeGreaterThan(0);
      for (const c of b.crowns) expect(volume(scene, c.id), c.id).toBeGreaterThan(0);
    });
  }

  it("a roof is a plane over the walls: the highest point of the slice house's roof is its ridge, 2.025 m over the plate", () => {
    const b = compile(loadHouse("slice").head);
    const scene = buildScene(b);
    const p = scene.meshes.get("roof/roof_main")!.geometry.getAttribute("position");
    let top = -Infinity;
    for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
    expect(top).toBeCloseTo(5.4 + 2.025, 4);
  });

  it("the gable end of the slice house rises from the plate to the ridge in the middle of its wall", () => {
    const b = compile(loadHouse("slice").head);
    const scene = buildScene(b);
    const p = scene.meshes.get("crown/wall/u_ext_3")!.geometry.getAttribute("position");
    let top = -Infinity, bottom = Infinity;
    for (let i = 0; i < p.count; i++) {
      top = Math.max(top, p.getY(i));
      bottom = Math.min(bottom, p.getY(i));
    }
    expect(bottom).toBeCloseTo(5.4, 4);
    // it stops half the roof's thickness (90 mm) under the roof's surface, inside the roof's own slab, so that the two do not fight for the pixel
    expect(top).toBeCloseTo(5.4 + 2.025 - 0.09, 4);
  });
});

describe("the edge of a floor slab takes the wall's material", () => {
  it("the outline's edge is a mesh of its own with the role of the exterior wall, the top, the bottom and the holes' sides stay floor", () => {
    for (const name of SLICE_HOUSES) {
      const b = compile(loadHouse(name).head);
      const scene = buildScene(b);
      for (const f of b.floors) {
        const floor = scene.meshes.get(f.id)!;
        const edge = scene.meshes.get(`${f.id}/edge`)!;
        expect(floor.userData.role).toBe("floor");
        expect(edge.userData.role).toBe("wall");
        expect(edge.material).toBe(scene.meshes.get(b.walls[0]!.id)!.material);
        expect(edge.userData.key).toBe(f.key);
        // the edge is the outline's sides: as many quads as the outline has corners, 2 triangles each, all vertical
        expect(edge.geometry.getAttribute("position").count / 3).toBe(f.outer.length * 2);
        const n = edge.geometry.getAttribute("normal");
        for (let i = 0; i < n.count; i++) expect(Math.abs(n.getY(i))).toBeLessThan(1e-6);
        // and the floor mesh has no vertical face on the outline: its normals are up and down, and its holes' sides
        const holeSides = f.holes.reduce((s, h) => s + h.length * 2, 0);
        const fn = floor.geometry.getAttribute("normal");
        let vertical = 0;
        for (let i = 0; i < fn.count; i += 3) if (Math.abs(fn.getY(i)) < 1e-6) vertical++;
        expect(vertical).toBe(holeSides);
      }
    }
  });
});

describe("posts and beams", () => {
  const b = compile(structureHouse().head);
  const scene = buildScene(b);
  it("a mesh for every post and every beam, named by its product, a closed solid of its section and height, with the role of its kind and the entities it stands for", () => {
    expect(b.posts.length).toBeGreaterThan(0);
    expect(b.beams.length).toBeGreaterThan(0);
    for (const p of b.posts) {
      const m = scene.meshes.get(p.id)!;
      expect(m.userData.role).toBe("post");
      expect(m.userData.key).toBe(p.key);
      expect(m.userData.source).toEqual(p.source);
      expect(volume(scene, p.id) / (ringArea(p.ring) * (p.head - p.z0) * M2 * M), p.id).toBeCloseTo(1, 4);
    }
    for (const x of b.beams) {
      const m = scene.meshes.get(x.id)!;
      expect(m.userData.role).toBe("beam");
      expect(m.userData.key).toBe(x.key);
      expect(m.userData.source).toEqual(x.source);
      expect(volume(scene, x.id) / (ringArea(x.ring) * (x.z1 - x.z0) * M2 * M), x.id).toBeCloseTo(1, 4);
    }
  });

});

describe("a flat roof sits on the walls", () => {
  it("the courtyard house's flat roof has its underside at the top plate (2.7 m) and a slab 180 mm over it, the walls stop at the plate: no two faces in one plane", () => {
    const scene = buildScene(compile(loadHouse("courtyard").head));
    const p = scene.meshes.get("roof/roof_main")!.geometry.getAttribute("position");
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < p.count; i++) {
      lo = Math.min(lo, p.getY(i));
      hi = Math.max(hi, p.getY(i));
    }
    expect(lo).toBeCloseTo(2.7, 4);
    expect(hi).toBeCloseTo(2.7 + 0.18, 4);
  });
});

describe("the colours are by role", () => {
  it("a material for each role, shared by every mesh of the role", () => {
    const scene = buildScene(compile(loadHouse("slice").head));
    const byRole = new Map<string, Set<unknown>>();
    for (const m of scene.meshes.values()) byRole.set(m.userData.role, (byRole.get(m.userData.role) ?? new Set()).add(m.material));
    for (const [role, mats] of byRole) expect(mats.size, role).toBe(1);
    expect(byRole.has("wall") && byRole.has("floor") && byRole.has("roof") && byRole.has("stair") && byRole.has("glass")).toBe(true);
  });
});

/** Two scenes are the same when their meshes are: the same ids, the same keys, roles and sources, and every number of every vertex. */
function sameScene(a: Scene, b: Scene, label: string) {
  const da = describeScene(a);
  const db = describeScene(b);
  expect(da.map((m) => m.id), label).toEqual(db.map((m) => m.id));
  for (let i = 0; i < da.length; i++) {
    expect(da[i]!.data, `${label} ${da[i]!.id}`).toEqual(db[i]!.data);
    expect(da[i]!.positions.length, `${label} ${da[i]!.id} vertices`).toBe(db[i]!.positions.length);
    expect(da[i]!.positions, `${label} ${da[i]!.id} positions`).toEqual(db[i]!.positions);
    expect(da[i]!.normals, `${label} ${da[i]!.id} normals`).toEqual(db[i]!.normals);
  }
}

describe("the storey of every part", () => {
  for (const name of SLICE_HOUSES) {
    it(`${name}: every mesh stands on a storey of the building, and a wall's frames, plinth and openings are on the wall's own`, () => {
      const b = compile(loadHouse(name).head);
      const scene = buildScene(b);
      const storeys = new Set(b.storeys.map((s) => s.id));
      for (const m of scene.meshes.values()) expect(storeys.has(m.userData.storey), `${m.name} on ${m.userData.storey}`).toBe(true);
      for (const w of b.walls) {
        for (const id of [w.id, `${w.id}/plinth`, `${w.id}/frames`, `${w.id}/doorframes`, ...w.openings.map((o) => `opening/${o.id}`)]) {
          const m = scene.meshes.get(id);
          if (m) expect(m.userData.storey, id).toBe(w.storey);
        }
      }
    });
  }
});

describe("the plinth at the foot of a house", () => {
  for (const name of SLICE_HOUSES) {
    const b = compile(loadHouse(name).head);
    const scene = buildScene(b);
    const ground = b.storeys.reduce((low, s) => (s.floor < low.floor ? s : low)).id;
    const plinths = [...scene.meshes.values()].filter((m) => m.userData.kind === "plinth");
    const bounds = (id: string) => {
      const p = scene.meshes.get(id)!.geometry.getAttribute("position");
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < p.count; i++) { lo = Math.min(lo, p.getY(i)); hi = Math.max(hi, p.getY(i)); }
      return { lo, hi };
    };

    it(`${name}: stands under the outside walls of the lowest storey only, from 300 mm below the floor to a millimetre above it`, () => {
      expect(plinths.length).toBeGreaterThan(0);
      for (const m of plinths) {
        const w = b.walls.find((x) => `${x.id}/plinth` === m.name)!;
        expect(w.storey, m.name).toBe(ground);
        expect(w.role, m.name).toBe("wall");
        const { lo, hi } = bounds(m.name);
        expect(lo).toBeCloseTo(w.z0 * M - 0.3, 5);
        expect(hi).toBeCloseTo(w.z0 * M + 0.001, 5);
        expect(volume(scene, m.name), m.name).toBeGreaterThan(0);
        expect(m.userData.role).toBe("plinth");
        expect(m.userData.key, m.name).toBe(w.key);
      }
    });

    it(`${name}: is broken where a door is cut and goes on under a window`, () => {
      for (const m of plinths) {
        const w = b.walls.find((x) => `${x.id}/plinth` === m.name)!;
        const [a, c] = w.axis, len = Math.hypot(c.x - a.x, c.y - a.y);
        const along = (x: number, z: number) => ((x / M - a.x) * (c.x - a.x) + (z / M - a.y) * (c.y - a.y)) / len;
        const p = m.geometry.getAttribute("position");
        for (const o of w.openings) {
          if (o.kind !== "door" || o.sill > w.z0 + 1) continue;
          const lo = Math.min(along(o.a.x * M, o.a.y * M), along(o.b.x * M, o.b.y * M)), hi = Math.max(along(o.a.x * M, o.a.y * M), along(o.b.x * M, o.b.y * M));
          for (let i = 0; i < p.count; i++) {
            const s = along(p.getX(i), p.getZ(i));
            expect(s > lo + 5 && s < hi - 5, `${m.name} has a vertex at ${s} in the door ${lo}..${hi}`).toBe(false);
          }
        }
      }
    });
  }

  it("meets itself at the corners: the ledges of two walls share their outer corner exactly, on the line the walls are mitred on", () => {
    const b = compile(loadHouse("slice").head);
    const scene = buildScene(b);
    const owners = new Map<string, Set<string>>();
    for (const m of scene.meshes.values()) {
      if (m.userData.kind !== "plinth") continue;
      const p = m.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getY(i) - (b.walls.find((w) => `${w.id}/plinth` === m.name)!.z0 * M + 0.001)) > 1e-6) continue;
        const at = `${p.getX(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
        owners.set(at, (owners.get(at) ?? new Set()).add(m.name));
      }
    }
    // a house outline of four outside walls has four corners, each one shared by the ledges of two walls
    const shared = [...owners.values()].filter((s) => s.size >= 2).length;
    expect(shared).toBeGreaterThanOrEqual(4);
  });

  it("is a role of its own, concrete grey in the flat palette, and one material for all of it", () => {
    const scene = buildScene(compile(loadHouse("slice").head));
    const mats = new Set([...scene.meshes.values()].filter((m) => m.userData.kind === "plinth").map((m) => m.material));
    expect(mats.size).toBe(1);
    expect([...mats][0]).toBe(scene.materials.plinth);
  });
});

describe("the frames of windows and doors", () => {
  for (const name of SLICE_HOUSES) {
    const b = compile(loadHouse(name).head);
    const scene = buildScene(b);
    it(`${name}: a wall with windows has one light frame mesh, a wall with a door that has a leaf one dark, and a wall with neither has none`, () => {
      for (const w of b.walls) {
        const windows = w.openings.some((o) => o.kind === "window");
        const doors = w.openings.some((o) => o.kind === "door" && o.style !== "opening");
        expect(scene.meshes.has(`${w.id}/frames`), `${w.id} frames`).toBe(windows);
        expect(scene.meshes.has(`${w.id}/doorframes`), `${w.id} door frames`).toBe(doors);
        for (const id of [`${w.id}/frames`, `${w.id}/doorframes`]) {
          const m = scene.meshes.get(id);
          if (!m) continue;
          expect(m.userData.key).toBe(w.key);
          expect(m.userData.kind).toBe("frame");
          expect(volume(scene, id), id).toBeGreaterThan(0);
        }
      }
    });

    it(`${name}: a frame stays within the height of its openings and does not reach into the room`, () => {
      for (const w of b.walls) {
        const m = scene.meshes.get(`${w.id}/frames`);
        if (!m) continue;
        const lo = Math.min(...w.openings.filter((o) => o.kind === "window").map((o) => o.sill)), hi = Math.max(...w.openings.filter((o) => o.kind === "window").map((o) => o.head));
        const p = m.geometry.getAttribute("position");
        for (let i = 0; i < p.count; i++) {
          // from the bottom of the sill to the top of the casing
          expect(p.getY(i), m.name).toBeGreaterThanOrEqual((lo - 10 * (OPENING.sillBelowMm + OPENING.sillMm)) * M - 1e-6);
          expect(p.getY(i), m.name).toBeLessThanOrEqual((hi + 10 * OPENING.casingHeadMm) * M + 1e-6);
        }
      }
    });
  }
});

describe("doors drawn as doors", () => {
  for (const name of SLICE_HOUSES) {
    const b = compile(loadHouse(name).head);
    const scene = buildScene(b);
    const doors = b.walls.flatMap((w) => w.openings.filter((o) => o.kind === "door" && o.style !== "opening").map((o) => ({ w, o })));

    it(`${name}: a hinged door's leaf stands open in the room and a sliding door's is glass in its stiles`, () => {
      for (const { w, o } of doors) {
        const m = scene.meshes.get(`opening/${o.id}`)!;
        expect(m, o.id).toBeDefined();
        expect(volume(scene, m.name), o.id).toBeGreaterThan(0);
        if (o.style === "sliding") {
          expect(m.userData.role).toBe("glass");
          continue;
        }
        expect(m.userData.role).toBe("door");
        // open: some of the leaf is well outside the thickness of the wall it hangs in
        const [a, c] = w.axis, len = Math.hypot(c.x - a.x, c.y - a.y);
        const p = m.geometry.getAttribute("position");
        let off = 0;
        for (let i = 0; i < p.count; i++) off = Math.max(off, Math.abs(((p.getZ(i) / M - a.y) * (c.x - a.x) - (p.getX(i) / M - a.x) * (c.y - a.y)) / len));
        expect(off, o.id).toBeGreaterThan(w.thickness / 2 + 2000);
      }
    });

    it(`${name}: a hinged door has a handle on a mesh of metal, a sliding or open one none`, () => {
      for (const w of b.walls) {
        const handled = w.openings.some((o) => o.kind === "door" && (o.style === "single" || o.style === "double"));
        const m = scene.meshes.get(`${w.id}/hardware`);
        expect(!!m, `${w.id} hardware`).toBe(handled);
        if (m) expect(m.userData.role).toBe("metal");
      }
    });
  }
});

describe("the rails of a stair", () => {
  it("run along each flight at hand height over the line of the nosings, for every stair that has flights", () => {
    let seen = 0;
    for (const name of SLICE_HOUSES) {
      const b = compile(loadHouse(name).head);
      const scene = buildScene(b);
      for (const s of b.stairs) {
        const m = scene.meshes.get(`${s.id}/rails`);
        if (!m || !s.flights.length) continue;
        seen++;
        expect(m.userData.role).toBe("rail");
        expect(m.userData.storey).toBe(s.lowerStorey);
        expect(volume(scene, m.name)).toBeGreaterThan(0);
        const p = m.geometry.getAttribute("position");
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < p.count; i++) { lo = Math.min(lo, p.getY(i)); hi = Math.max(hi, p.getY(i)); }
        // from about the lowest tread to a hand's height over the floor above
        expect(lo).toBeGreaterThan((s.lower - 10 * s.riser) * M);
        expect(hi).toBeLessThan((s.upper + 12000) * M);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe("an incremental scene is the scene", () => {
  it("a whole compile's changed keys are every key, and updating from them rebuilds the scene", () => {
    const b: ResolvedBuilding = compile(loadHouse("slice").head);
    const scene = buildScene(b);
    const full = compileFull(loadHouse("slice").head);
    expect(full.changed.size).toBeGreaterThan(20);
    sameScene(updateScene(scene, b, full.changed), buildScene(b), "whole");
  });
});
