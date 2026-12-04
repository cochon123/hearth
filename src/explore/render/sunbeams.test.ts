import { describe, expect, it, vi } from "vitest";
import { Color, DepthTexture, DirectionalLight, LessEqualCompare, PerspectiveCamera, Scene, WebGLRenderTarget, type WebGLRenderer } from "three";
import { pointInPolygon } from "@/core/geometry/polygons";
import { isRoom } from "@/core/model/guards";
import { buildDefaultHouse, buildSampleHouse } from "@/systems/sample";
import { skyFromTime } from "./sun";
import { SHAFT, pickShafts, shaftInverse, shaftSpan, sunShafts, toShaftFrame, type SunShaft, type V3 } from "./sunbeam-volumes";
import { SunbeamEffect } from "./sunbeams";
import { readVisit } from "@hearth/scene";
import { compiledFor } from "../build/compiled-sync";

const house = buildSampleHouse();
const visit = readVisit(compiledFor(house));
const shaftsAt = (hours: number, north = 0) => sunShafts(visit, skyFromTime(hours, north));
const byWindow = (shafts: SunShaft[], id: string) => shafts.find((shaft) => shaft.windowId === id);

describe("sunbeam shadow binding", () => {
  it("keeps a valid comparison texture when opening at night, then follows the sun's shadow", () => {
    const scene = new Scene();
    const effect = new SunbeamEffect(6, 28, scene, new PerspectiveCamera());
    const fallback = effect.uniforms.get("sbShadowMap")!.value as DepthTexture;
    expect(fallback.isDepthTexture).toBe(true);
    expect(fallback.compareFunction).toBe(LessEqualCompare);
    expect(fallback.version).toBeGreaterThan(0);
    const renderer = {} as WebGLRenderer;
    const input = new WebGLRenderTarget(1, 1);
    effect.setLight([], new Color(), [0, 1, 0]);
    effect.update(renderer, input, 0);
    expect(effect.uniforms.get("sbCount")!.value).toBe(0);
    expect(effect.uniforms.get("sbShadowMap")!.value).toBe(fallback);

    const sun = new DirectionalLight();
    sun.castShadow = true;
    sun.shadow.map = new WebGLRenderTarget(1, 1);
    sun.shadow.map.depthTexture = new DepthTexture(1, 1);
    sun.shadow.map.depthTexture.compareFunction = LessEqualCompare;
    scene.add(sun);
    // Light discovery is deliberately throttled while the scene is loading.
    for (let frame = 0; frame < 16; frame++) effect.update(renderer, input, 0);
    expect(effect.uniforms.get("sbShadowMap")!.value).toBe(sun.shadow.map.depthTexture);

    scene.remove(sun);
    effect.update(renderer, input, 0);
    expect(effect.uniforms.get("sbShadowMap")!.value).toBe(fallback);
    const disposed = vi.fn();
    fallback.addEventListener("dispose", disposed);
    effect.dispose();
    expect(disposed).toHaveBeenCalledOnce();
    sun.shadow.map.depthTexture.dispose();
    sun.shadow.map.dispose();
    input.dispose();
  });
});

/** A unit-ish shaft standing on the floor: aperture 1 m wide, 1 m tall, light going down and along +x. */
function box(over: Partial<SunShaft> = {}): SunShaft {
  const dir: V3 = [Math.SQRT1_2, -Math.SQRT1_2, 0];
  return { windowId: "w", levelId: "l", origin: [0, 2, 0], u: [0, 0, 1], v: [0, 1, 0], dir, floorY: 0, ceilingY: 2.7, length: 10, centre: [3, 2, 0.5], radius: 6, facing: 1, ...over };
}

describe("which windows the sun shines through", () => {
  it("lights only windows on the side the sun is on", () => {
    // 9:00: the sun is east-south-east. Kitchen east window yes, living room west window no.
    const morning = shaftsAt(9);
    expect(byWindow(morning, "gf_win_kitchen_e")).toBeDefined();
    expect(byWindow(morning, "gf_win_living_w")).toBeUndefined();
    // Evening sun is west-north-west: the reverse.
    const evening = shaftsAt(18.5);
    expect(byWindow(evening, "gf_win_living_w")).toBeDefined();
    expect(byWindow(evening, "gf_win_kitchen_e")).toBeUndefined();
  });

  it("shines nowhere at night and at noon only on the sun's side", () => {
    expect(shaftsAt(21)).toEqual([]);
    expect(shaftsAt(2)).toEqual([]);
    const noon = shaftsAt(12);
    expect(noon.length).toBeGreaterThan(0);
    for (const shaft of noon) expect(shaft.windowId).not.toMatch(/living_[12]|kitchen_n|primary_n|bed2$/);
  });

  it("needs the sun a couple of degrees up", () => {
    const sky = skyFromTime(9, 0);
    expect(sunShafts(visit, { ...sky, altitude: SHAFT.minAltitude - 0.001 })).toEqual([]);
    expect(sunShafts(visit, { ...sky, altitude: SHAFT.minAltitude + 0.001 }).length).toBeGreaterThan(0);
  });

  it("turns with the house when north changes", () => {
    const rotated = shaftsAt(9, 180).map((shaft) => shaft.windowId);
    expect(rotated).toContain("gf_win_living_w");
    expect(rotated).not.toContain("gf_win_kitchen_e");
  });

  it("only uses external windows that face into a room", () => {
    const external = new Set(Object.values(house.elements).filter((el) => el.kind === "window" && house.elements[el.wallId]?.kind === "wall" && (house.elements[el.wallId] as { wallRole: string }).wallRole === "external").map((el) => el.id));
    for (const hours of [8, 10, 14, 17, 19]) for (const shaft of shaftsAt(hours)) expect(external.has(shaft.windowId)).toBe(true);
  });

  it("fades in as the sun comes square onto the glass", () => {
    const sky = skyFromTime(9, 0);
    const grazing = sunShafts(visit, { altitude: 0.7, direction: [0.1, 0.5, 0.86] });
    const faint = byWindow(grazing, "gf_win_kitchen_e")!;
    expect(faint.facing).toBeLessThan(1);
    expect(byWindow(sunShafts(visit, sky), "gf_win_kitchen_e")!.facing).toBe(1);
    expect(sunShafts(visit, { altitude: 0.7, direction: [0.01, 0.1, 1] }).every((shaft) => shaft.windowId !== "gf_win_kitchen_e")).toBe(true);
  });
});

it("continues upper stairwell sunlight through the opening to the floor below", () => {
  const model = buildDefaultHouse("2026-10-23T00:00:00Z");
  const shafts = sunShafts(readVisit(compiledFor(model)), { altitude: .6, direction: [-.8, .6, 0] });
  const stair = shafts.find(shaft => shaft.windowId === "up_win_stair");
  expect(stair).toBeDefined();
  expect(stair!.floorY).toBeCloseTo(.02, 6);
  const bedroom = shafts.find(shaft => shaft.windowId === "up_win_bed3_w");
  if (bedroom) expect(bedroom.floorY).toBeCloseTo(model.levels[1]!.elevationMm / 1000 + .02, 6);
});

describe("shaft geometry", () => {
  const morning = shaftsAt(9);
  const sky = skyFromTime(9, 0);
  const kitchen = byWindow(morning, "gf_win_kitchen_e")!;

  it("travels away from the sun, into the room", () => {
    for (let i = 0; i < 3; i += 1) expect(kitchen.dir[i]).toBeCloseTo(-sky.direction[i]!, 10);
    expect(kitchen.dir[0]).toBeLessThan(0); // the east window sends light west
    expect(kitchen.dir[1]).toBeLessThan(0);
  });

  it("opens on the inside of the east wall, inset from the frame", () => {
    // Wall x = 12 m, 0.2 m thick; the glazing sits a sixth of the thickness off the centre line, minus the frame depth.
    expect(kitchen.origin[0]).toBeCloseTo(12 - (SHAFT.startBehind - 0.2 / 6), 6);
    expect(kitchen.origin[1]).toBeCloseTo(0.9 + SHAFT.inset, 6);
    expect(kitchen.origin[2]).toBeCloseTo(0.9 + SHAFT.inset, 6); // window spans y 900..2100 mm
    expect(kitchen.u).toEqual([0, 0, 1.2 - SHAFT.inset * 2]);
    expect(kitchen.v[1]).toBeCloseTo(1.2 - SHAFT.inset * 2, 10);
    expect(kitchen.v[0]).toBe(0);
  });

  it("uses the storey's finished floor and ceiling as clipping planes", () => {
    const upper = byWindow(shaftsAt(9), "l1_win_bed2_e")!;
    expect(kitchen.floorY).toBeCloseTo(0.02, 10);
    expect(upper.floorY).toBeCloseTo(2.72, 10);
    expect(kitchen.ceilingY).toBeGreaterThan(2.3);
    expect(kitchen.ceilingY).toBeLessThan(2.7);
    expect(upper.ceilingY).toBeGreaterThan(upper.floorY + 2);
  });

  it("ends where the sun reaches the floor, or at the length cap", () => {
    const top = kitchen.origin[1] + kitchen.v[1];
    expect(kitchen.length).toBeCloseTo((top - kitchen.floorY) / -kitchen.dir[1], 6);
    const nearHorizon = byWindow(sunShafts(visit, { altitude: 0.04, direction: [0.9992, 0.04, 0] }), "gf_win_kitchen_e")!;
    expect(nearHorizon.length).toBe(SHAFT.maxLength);
  });

  it("lands on the sunlit patch inside the room it lights", () => {
    const rooms = Object.values(house.elements).filter(isRoom);
    const centre: V3 = [kitchen.origin[0] + (kitchen.u[0] + kitchen.v[0]) / 2, kitchen.origin[1] + kitchen.v[1] / 2, kitchen.origin[2] + (kitchen.u[2] + kitchen.v[2]) / 2];
    const travel = (centre[1] - kitchen.floorY) / -kitchen.dir[1];
    const land = { x: (centre[0] + kitchen.dir[0] * travel) * 1000, y: (centre[2] + kitchen.dir[2] * travel) * 1000 };
    const room = rooms.find((r) => r.levelId === kitchen.levelId && pointInPolygon(land, r.polygon));
    expect(room?.id).toBe("gf_room_kitchen");
  });

  it("bounds the whole shaft with its sphere", () => {
    for (const shaft of [kitchen, ...morning]) {
      for (const a of [0, 1]) for (const b of [0, 1]) for (const s of [0, shaft.length]) {
        const p = [0, 1, 2].map((i) => shaft.origin[i]! + a * shaft.u[i]! + b * shaft.v[i]! + s * shaft.dir[i]!);
        expect(Math.hypot(p[0]! - shaft.centre[0], p[1]! - shaft.centre[1], p[2]! - shaft.centre[2])).toBeLessThanOrEqual(shaft.radius + 1e-9);
      }
    }
  });
});

describe("shaft frame and ray clipping", () => {
  const shaft = box();

  it("maps the aperture corners to the unit square and light travel to metres", () => {
    expect(toShaftFrame(shaft, [0, 2, 0])).toEqual([0, 0, 0]);
    const corner = toShaftFrame(shaft, [0, 2, 1]);
    expect(corner[0]).toBeCloseTo(1, 12); expect(corner[1]).toBeCloseTo(0, 12); expect(corner[2]).toBeCloseTo(0, 12);
    const up = toShaftFrame(shaft, [0, 3, 0]);
    expect(up[1]).toBeCloseTo(1, 12);
    const along = toShaftFrame(shaft, [3 * Math.SQRT1_2, 2 - 3 * Math.SQRT1_2, 0]);
    expect(along[0]).toBeCloseTo(0, 12); expect(along[1]).toBeCloseTo(0, 12); expect(along[2]).toBeCloseTo(3, 12);
  });

  it("is the inverse of the shaft's own basis for an oblique sun", () => {
    const real = byWindow(shaftsAt(9), "gf_win_kitchen_e")!;
    const m = shaftInverse(real);
    for (const [column, basis] of [[0, real.u], [1, real.v], [2, real.dir]] as const) {
      const image = [0, 1, 2].map((row) => m[row]! * basis[0] + m[3 + row]! * basis[1] + m[6 + row]! * basis[2]);
      image.forEach((value, row) => expect(value).toBeCloseTo(row === column ? 1 : 0, 10));
    }
  });

  it("clips a ray to the stretch inside the shaft", () => {
    // Straight down the middle from the side: enters at the shaft wall z=0, leaves at z=1.
    const span = shaftSpan(shaft, [0.5, 1.7, -2], [0, 0, 1])!;
    expect(span[0]).toBeCloseTo(2, 9);
    expect(span[1]).toBeCloseTo(3, 9);
  });

  it("stops at the floor and at the ceiling", () => {
    // A column of light falling from y=3: the shaft alone would run to y=-7.
    const column = (over: Partial<SunShaft>) => box({ origin: [0, 3, 0], u: [1, 0, 0], v: [0, 0, 1], dir: [0, -1, 0], floorY: 1, ceilingY: 3.5, ...over });
    const down = shaftSpan(column({}), [0.5, 3.4, 0.5], [0, -1, 0])!;
    expect(down[0]).toBeCloseTo(0.4, 9); // enters through the aperture
    expect(down[1]).toBeCloseTo(2.4, 9); // stops on the floor at y=1
    const capped = shaftSpan(column({ ceilingY: 2.8 }), [0.5, 3.4, 0.5], [0, -1, 0])!;
    expect(capped[0]).toBeCloseTo(0.6, 9); // nothing above the ceiling plane
  });

  it("stops at the shaft length and at the scene depth", () => {
    const short = box({ length: 1 });
    expect(shaftSpan(short, [0, 2.5, 0.5], [Math.SQRT1_2, -Math.SQRT1_2, 0])![1]).toBeCloseTo(1, 9);
    const walled = shaftSpan(shaft, [0.5, 1.7, -2], [0, 0, 1], 2.4)!;
    expect(walled[1]).toBeCloseTo(2.4, 9);
    expect(shaftSpan(shaft, [0.5, 1.7, -2], [0, 0, 1], 1.5)).toBeNull();
  });

  it("misses rays that go around, behind or away from the shaft", () => {
    expect(shaftSpan(shaft, [0.5, 1.7, 3], [0, 0, 1])).toBeNull();
    expect(shaftSpan(shaft, [-3, 2.5, 0.5], [-1, 0, 0])).toBeNull();
    expect(shaftSpan(shaft, [0.5, 5, -2], [0, 0, 1])).toBeNull();
  });

  it("includes the whole ray when the eye is inside the shaft", () => {
    const inside = shaftSpan(shaft, [2, 0.5, 0.5], [Math.SQRT1_2, -Math.SQRT1_2, 0])!;
    expect(inside[0]).toBe(0);
    expect(inside[1]).toBeCloseTo(0.5 / Math.SQRT1_2, 9); // floor ends it
  });
});

describe("choosing shafts for a frame", () => {
  const near = box({ windowId: "near", centre: [1, 1, 0], radius: 2 });
  const mid = box({ windowId: "mid", centre: [6, 1, 0], radius: 2 });
  const far = box({ windowId: "far", centre: [20, 1, 0], radius: 2 });
  const hidden = box({ windowId: "hidden", centre: [2, 1, 0], radius: 1 });
  const run = (shafts: SunShaft[], size: number, visible: (shaft: SunShaft) => boolean = () => true) => {
    const picked = new Array<SunShaft>(size), away = new Array<number>(size).fill(0);
    const count = pickShafts(shafts, [0, 1, 0], picked, away, visible);
    return picked.slice(0, count).map((shaft) => shaft.windowId);
  };

  it("takes the nearest ones first, up to the budget", () => {
    expect(run([far, mid, near], 2)).toEqual(["near", "mid"]);
    expect(run([far, mid, near], 5)).toEqual(["near", "mid", "far"]);
    expect(run([], 3)).toEqual([]);
  });

  it("skips shafts that are out of view", () => {
    expect(run([far, hidden, mid, near], 3, (shaft) => shaft.windowId !== "hidden")).toEqual(["near", "mid", "far"]);
  });

  it("measures from the shaft's body, so standing in a long shaft ranks it first", () => {
    const long = box({ windowId: "long", centre: [8, 1, 0], radius: 16 });
    expect(run([mid, long], 1)).toEqual(["long"]);
  });
});
