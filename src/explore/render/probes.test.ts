import { describe, expect, it } from "vitest";
import { MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, ShaderChunk, ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from "three";
import { createEmptyHouse } from "@/core/samples/empty";
import { pointInPolygon, distanceToPolygonBoundary } from "@/core/geometry/polygons";
import type { HouseModel } from "@/core/model/types";
import type { RoomElement } from "@/core/model/elements";
import { buildIndoorMask, type IndoorMask } from "./indoor-mask";
import { probeRooms, roomProbePoint } from "./probe-rooms";
import { adaptExposure, applyProbeShader, setIndoorMask, meterStops, pickNeighborRoom, probeBoxAmount, probeDisplayGain, resolveFocusRoom, roomBrightness, roomExposureStops, type RoomBox } from "./probes";
import { LOOK } from "./look";
import { readVisit } from "@hearth/scene";
import { compiledFor, wallsAroundRooms } from "../build/compiled-sync";
const visitOf = (model: HouseModel) => readVisit(compiledFor(model));

const L_SHAPE = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 6000 }, { x: 0, y: 6000 }];

function house(): HouseModel {
  const model = createEmptyHouse();
  model.levels = [
    { id: "ground", name: "Ground", order: 0, elevationMm: 0, heightMm: 3000 },
    { id: "upper", name: "Upper", order: 1, elevationMm: 3000, heightMm: 2800 },
  ];
  const ell: RoomElement = { id: "ell", kind: "room", systemId: "architecture", levelId: "ground", roomType: "living", polygon: L_SHAPE };
  const loft: RoomElement = { id: "loft", kind: "room", systemId: "architecture", levelId: "upper", roomType: "bedroom", polygon: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2000 }, { x: 0, y: 2000 }] };
  model.elements = { ell, loft };
  return wallsAroundRooms(model);
}

/** Mask value at a world point (metres) on a storey band. */
function sample(mask: IndoorMask, x: number, z: number, level: number): number {
  const col = Math.floor((x - mask.origin[0]) / mask.size[0] * mask.width);
  const row = level * (mask.band + 2) + 1 + Math.floor((z - mask.origin[1]) / mask.size[1] * mask.band);
  return mask.data[row * mask.width + col]!;
}

describe("indoor mask", () => {
  it("marks each storey's rooms in its own band", () => {
    const mask = buildIndoorMask(visitOf(house()))!;
    expect(mask.floors).toEqual([0, 3]);
    expect(mask.tops).toEqual([3, 5.8]);
    expect(mask.height).toBe(2 * (mask.band + 2));
    expect(sample(mask, 1, 5, 0)).toBe(255);
    expect(sample(mask, 5, 1, 0)).toBe(255);
    // The L's missing corner is outdoors on the ground, and the loft only covers its own square upstairs.
    expect(sample(mask, 4.5, 4.5, 0)).toBe(0);
    expect(sample(mask, 1, 1, 1)).toBe(255);
    expect(sample(mask, 1, 5, 1)).toBe(0);
  });

  it("grows rooms past their inner wall faces but not through the wall", () => {
    const mask = buildIndoorMask(visitOf(house()))!;
    expect(sample(mask, -0.08, 3, 0)).toBe(255);
    expect(sample(mask, -0.3, 3, 0)).toBe(0);
  });

  it("is empty without rooms", () => {
    expect(buildIndoorMask(visitOf(createEmptyHouse()))).toBeNull();
  });
});

describe("room probes", () => {
  it("samples an L-shaped room inside it, clear of the walls", () => {
    const p = roomProbePoint(L_SHAPE);
    expect(pointInPolygon(p, L_SHAPE)).toBe(true);
    expect(distanceToPolygonBoundary(p, L_SHAPE)).toBeGreaterThan(500);
  });

  it("places each probe at eye height and boxes it to the room", () => {
    const rooms = probeRooms(visitOf(house()));
    const loft = rooms.find((room) => room.id === "loft")!;
    expect(loft.levelId).toBe("upper");
    expect(loft.position[1]).toBeCloseTo(3 + LOOK.probe.height, 5);
    expect(loft.min).toEqual([0, 3, 0]);
    expect(loft.max[0]).toBe(2);
    expect(loft.max[1]).toBeGreaterThan(5);
    expect(loft.max[1]).toBeLessThanOrEqual(5.8);
  });
});

const luma = (rgb: readonly number[]) => 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;

describe("room light continuity", () => {
  const living: RoomBox = { id: "living", min: [0.2, 0, 0.2], max: [7, 2.7, 5.3] };
  const kitchen: RoomBox = { id: "kitchen", min: [7.2, 0, 0.2], max: [11.8, 2.7, 5.3] };
  const rooms = [living, kitchen];

  it("keeps the room just left while the camera is in the wall gap", () => {
    expect(resolveFocusRoom(null, [7.1, 1.6, 2.4], rooms, "living", LOOK.probe.holdMeters)).toBe("living");
    expect(resolveFocusRoom("kitchen", [7.1, 1.6, 2.4], rooms, "living", LOOK.probe.holdMeters)).toBe("kitchen");
  });

  it("follows the room under the camera and lets go once outside", () => {
    expect(resolveFocusRoom(null, [9, 1.6, 2.4], rooms, "living", LOOK.probe.holdMeters)).toBe("kitchen");
    expect(resolveFocusRoom(null, [7.1, 1.6, 14], rooms, "living", LOOK.probe.holdMeters)).toBeNull();
    expect(resolveFocusRoom(null, null, rooms, "living", LOOK.probe.holdMeters)).toBeNull();
  });

  it("prefers the tighter room when boxes overlap", () => {
    const hall: RoomBox = { id: "hall", min: [6.5, 0, 2], max: [7.4, 2.7, 3] };
    expect(resolveFocusRoom(null, [6.8, 1.6, 2.4], [living, hall], null, 0.65)).toBe("hall");
  });

  it("keeps the room just left live, so stepping between two rooms changes no surface's light", () => {
    const hall: RoomBox = { id: "hall", min: [0.2, 0, 5.5], max: [11.8, 2.7, 7] };
    const reach = LOOK.probe.slotReach, keep = LOOK.probe.slotHysteresis;
    const all = [living, kitchen, hall];
    // Just inside the kitchen, the living room is the neighbour; just back in the living room, the kitchen is.
    expect(pickNeighborRoom([7.4, 1.6, 2.4], all, "kitchen", null, reach, keep)).toBe("living");
    expect(pickNeighborRoom([6.8, 1.6, 2.4], all, "living", "living", reach, keep)).toBe("kitchen");
    // A held neighbour stays until another is clearly closer.
    expect(pickNeighborRoom([5, 1.6, 4.9], all, "living", "kitchen", reach, keep)).toBe("hall");
    expect(pickNeighborRoom([6.5, 1.6, 4.9], all, "living", "kitchen", reach, keep)).toBe("kitchen");
    // Too far from every other room, or no eye at all: nothing next door.
    expect(pickNeighborRoom([3, 1.6, 2.4], [living, kitchen], "living", null, 2, keep)).toBeNull();
    expect(pickNeighborRoom(null, all, "living", null, reach, keep)).toBeNull();
  });

  it("keeps box projection on across a room change and fades it only toward the sky", () => {
    expect(probeBoxAmount(1, 1, 0)).toBe(1);
    expect(probeBoxAmount(1, 1, 0.5)).toBe(1);
    expect(probeBoxAmount(1, 0, 0)).toBe(1);
    expect(probeBoxAmount(1, 0, 1)).toBe(0);
    expect(probeBoxAmount(0, 1, 0)).toBe(0);
  });

  it("keeps the first room's brightness and pulls the next room toward it, but only so far", () => {
    const dim: [number, number, number] = [0.03, 0.05, 0.02];
    const warm: [number, number, number] = [1.4, 0.8, 0.45];
    const shown = (color: [number, number, number], reference = 0) => {
      const gain = probeDisplayGain(color, reference);
      return luma(color.map((channel, index) => channel * gain[index]!));
    };
    expect(shown(dim)).toBeGreaterThan(luma(dim) * 0.9);
    // A sunlit room after a dim one is calmed by at most the cap, so it still reads brighter.
    expect(shown(warm, luma(dim))).toBeLessThan(luma(warm) * 0.6);
    expect(shown(warm, luma(dim))).toBeGreaterThan(luma(dim) * 4);
    const near: [number, number, number] = [0.04, 0.05, 0.03];
    expect(shown(near, luma(dim)) / luma(dim)).toBeCloseTo(1, 1);
    const gained = warm.map((channel, index) => channel * probeDisplayGain(warm)[index]!);
    const spread = (rgb: number[]) => Math.max(...rgb) / Math.min(...rgb);
    expect(spread(gained)).toBeLessThan(spread([...warm]));
    expect(roomBrightness(0.05, 0.06)).toBeCloseTo(0.06 / 0.05, 5);
    expect(roomBrightness(8, 0.05)).toBe(2 ** -LOOK.probe.gainStops);
  });

  it("exposes every room for the first room's light, the same whichever way the person came", () => {
    const reference = 0.25;
    expect(roomExposureStops(reference, 0)).toBe(meterStops(reference));
    // Within the light match, a room changes nothing.
    expect(roomExposureStops(0.4, reference)).toBe(meterStops(reference));
    expect(roomExposureStops(0.15, reference)).toBe(meterStops(reference));
    // Past it, the eye follows only a little: a dark store room still reads darker, a sunlit one brighter.
    const dark = roomExposureStops(0.03, reference);
    expect(dark).toBeGreaterThan(meterStops(reference));
    expect(dark).toBeLessThanOrEqual(meterStops(reference) + LOOK.exposure.gentleStops);
    expect(roomExposureStops(2, reference)).toBeLessThan(meterStops(reference));
  });

  it("holds exposure inside the dead-band and eases a large gap without arriving at once", () => {
    expect(adaptExposure(1, 2 ** 0.04, 1)).toBe(1);
    const stepped = adaptExposure(1, 2, 0.2);
    expect(stepped).toBeGreaterThan(1);
    expect(stepped).toBeLessThan(1.4);
    let value = 1;
    for (let i = 0; i < 80; i++) value = adaptExposure(value, 2, 0.1);
    const gap = Math.abs(Math.log2(value) - Math.log2(2));
    expect(gap).toBeLessThanOrEqual(LOOK.exposure.deadbandStops + 0.02);
    expect(gap).toBeGreaterThan(0);
  });
});

describe("probe shader", () => {
  const compile = (material: MeshStandardMaterial) => {
    const lib = material instanceof MeshPhysicalMaterial ? ShaderLib.physical : ShaderLib.standard;
    const shader = { uniforms: { ...lib.uniforms }, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader } as unknown as WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, {} as WebGLRenderer);
    return shader;
  };

  it("rewrites three's own chunks: indoor light, room reflections and sky fog", () => {
    for (const material of [new MeshStandardMaterial(), new MeshPhysicalMaterial()]) {
      applyProbeShader(material);
      const shader = compile(material);
      // A silent miss would leave the house lit as before; every hook must land.
      expect(shader.fragmentShader).toContain("exploreIn = exploreIndoor(");
      expect(shader.fragmentShader).toContain("mix( 1.0, exploreIndoorFill, exploreIn )");
      expect(shader.fragmentShader).toContain("exploreProbeMin, exploreProbeMax, exploreProbePos, exploreProbeBox )");
      expect(shader.fragmentShader).toContain("exploreRoomWeights( vExploreWorld, exploreNormal );");
      expect(shader.fragmentShader).toContain("exploreRooms( envMapColor.rgb * envMapIntensity * exploreIndoorIbl, worldNormal, 1.0, false )");
      expect(shader.fragmentShader).toContain("exploreRooms( envMapColor.rgb * envMapIntensity * exploreIndoorIbl, exploreReflect, roughness, true )");
      expect(shader.fragmentShader).toContain("exploreSkyEnv, envMapRotation * worldNormal");
      expect(shader.fragmentShader).toContain("exploreSkyEnv, envMapRotation * reflectVec");
      expect(shader.fragmentShader).toContain("vec3 exploreFog = fogColor;");
      expect(shader.vertexShader).toContain("vExploreWorld = ( modelMatrix");
      expect(shader.uniforms.exploreMask).toBeDefined();
      expect(shader.uniforms.exploreRoomEnvA).toBeDefined();
      expect(shader.uniforms.exploreRoomEnvB).toBeDefined();
      expect(material.customProgramCacheKey()).toMatch(/^explore-probe/);
    }
  });

  it("matches the chunk text it replaces", () => {
    expect(ShaderChunk.envmap_physical_pars_fragment).toContain("return PI * envMapColor.rgb * envMapIntensity;");
    expect(ShaderChunk.envmap_physical_pars_fragment).toContain("return envMapColor.rgb * envMapIntensity;");
    expect(ShaderChunk.lights_fragment_begin).toContain("irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );");
  });

  it("passes all eight storey bounds to the shader without stale upper floors", () => {
    const material = new MeshStandardMaterial();
    applyProbeShader(material);
    const shader = compile(material);
    const mask: IndoorMask = {
      data: new Uint8Array(16), width: 2, height: 8, band: 2,
      origin: [0, 0], size: [10, 10],
      floors: [0, 3, 6, 9, 12, 15, 18, 21], tops: [2.8, 5.8, 8.8, 11.8, 14.8, 17.8, 20.8, 23.8],
    };
    try {
      setIndoorMask(mask);
      expect(shader.uniforms.exploreLevelFloorA!.value.toArray()).toEqual([0, 3, 6, 9]);
      expect(shader.uniforms.exploreLevelFloorB!.value.toArray()).toEqual([12, 15, 18, 21]);
      expect(shader.uniforms.exploreLevelTopB!.value.toArray()).toEqual(mask.tops.slice(4));
      setIndoorMask({ ...mask, floors: [1], tops: [3.8] });
      expect(shader.uniforms.exploreMaskLevels!.value).toBe(1);
      expect(shader.uniforms.exploreLevelFloorB!.value.toArray()).toEqual([0, 0, 0, 0]);
    } finally {
      setIndoorMask(null);
      material.dispose();
    }
  });

  it("leaves other materials alone and patches once", () => {
    const basic = new MeshBasicMaterial();
    applyProbeShader(basic);
    expect(basic.userData.exploreProbe).toBeUndefined();
    const material = new MeshStandardMaterial();
    applyProbeShader(material);
    const first = material.onBeforeCompile;
    applyProbeShader(material);
    expect(material.onBeforeCompile).toBe(first);
  });
});
