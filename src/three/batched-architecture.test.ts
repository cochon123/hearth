import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { isDoor, isWall, isWindow } from "@/core/model/guards";
import type { DoorElement, WallElement, WindowElement } from "@/core/model/elements";
import { createEmptyHouse } from "@/core/samples/empty";
import { architectureCommands } from "@/systems/architecture/commands";
import type { OpeningCut } from "@/three/geometry";
import {
  WallShellGpuBuffers,
  WallStaticCache,
  architecturePickItems,
  buildWallStaticGeometries,
  doorInstances,
  windowInstances,
} from "./batched-architecture";

const reduce = createReduce(architectureCommands);

function house() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  let model = reduce(empty, {
    type: "architecture.addWall",
    payload: { id: "w", levelId, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, wallRole: "external" },
  });
  model = reduce(model, {
    type: "architecture.addDoor",
    payload: { id: "d", levelId, wallId: "w", offsetMm: 1500, widthMm: 900 },
  });
  model = reduce(model, {
    type: "architecture.addWindow",
    payload: { id: "wi", levelId, wallId: "w", offsetMm: 2800, widthMm: 800 },
  });
  const wall = model.elements.w;
  const door = model.elements.d;
  const win = model.elements.wi;
  if (!wall || !isWall(wall) || !door || !isDoor(door) || !win || !isWindow(win)) {
    throw new Error("expected wall, door and window");
  }
  return { model, levelId, wall, door, win };
}

function cutsFor(wall: WallElement, door: DoorElement, win: WindowElement): OpeningCut[] {
  return [
    { kind: "door", offsetMm: door.offsetMm, widthMm: door.widthMm, heightMm: door.heightMm, sillHeightMm: 0 },
    { kind: "window", offsetMm: win.offsetMm, widthMm: win.widthMm, heightMm: win.heightMm, sillHeightMm: win.sillHeightMm },
  ];
}

describe("batched architecture builders", () => {
  it("splits a wall with a door into full runs plus a lintel", () => {
    const { wall, door, win } = house();
    const entry = buildWallStaticGeometries({
      wall,
      openings: cutsFor(wall, door, win),
      levelElevationMm: 0,
    });
    expect(entry.role).toBe("external");
    // Three full-height runs (around the door and window) plus the door
    // lintel, the window sill and the window lintel.
    expect(entry.geoms.length).toBe(6);
    for (const geom of entry.geoms) {
      expect(geom.attributes.position!.count).toBeGreaterThan(0);
      geom.dispose();
    }
  });

  it("lays a window out as frame, glazing bars, casing and sill, plus glass", () => {
    const { wall, win } = house();
    const { opaque, glass } = windowInstances(wall, win, 0);
    expect(opaque.length).toBeGreaterThanOrEqual(9);
    expect(glass.length).toBe(1);
    const pane = glass[0]!;
    expect(pane.scale).toEqual([win.widthMm * 0.001, win.heightMm * 0.001, 0.018]);
    // Glass sits at sill + half height above the level floor.
    expect(pane.position[1]).toBeCloseTo((win.sillHeightMm + win.heightMm / 2) * 0.001, 6);
    // Frames share the wall orientation.
    for (const part of opaque) {
      expect(part.quaternion).toEqual(pane.quaternion);
    }
  });

  it("lays a door out as head, jambs and a leaf with panels and a handle", () => {
    const { wall, door } = house();
    const { opaque } = doorInstances(wall, door, 0);
    expect(opaque.length).toBeGreaterThanOrEqual(7);
    const frame = opaque[0]!;
    expect(frame.scale[0]).toBeCloseTo(door.widthMm * 0.001, 6);
  });

  it("caches per-wall static geometry by input identity", () => {
    const { wall, door, win } = house();
    const cache = new WallStaticCache();
    const input = { wall, openings: cutsFor(wall, door, win), levelElevationMm: 0 };
    const first = cache.acquire(input);
    expect(cache.acquire(input)).toBe(first);
    const moved: WallElement = { ...wall, b: { x: 4200, y: 0 } };
    const second = cache.acquire({ ...input, wall: moved });
    expect(second).not.toBe(first);
    expect(second.geoms.length).toBeGreaterThan(0);
    cache.dispose();
  });

  it("leaves no stale wall paint after a reset and re-apply", () => {
    // StrictMode / Fast Refresh run the shell's cleanup and effects again on
    // the same buffers. A wall removed afterwards must stop drawing.
    const { wall, door, win } = house();
    const cache = new WallStaticCache();
    const buffers = new WallShellGpuBuffers();
    const input = { wall, openings: cutsFor(wall, door, win), levelElevationMm: 0 };
    buffers.setWall(wall.id, cache.acquire(input));
    expect(buffers.external.drawnVertexCount).toBeGreaterThan(0);
    cache.dispose();
    buffers.reset();
    expect(buffers.external.drawnVertexCount).toBe(0);
    buffers.setWall(wall.id, cache.acquire(input));
    buffers.removeWall(wall.id);
    expect(buffers.external.drawnVertexCount).toBe(0);
    cache.dispose();
    buffers.reset();
  });

  it("builds one pick proxy per wall and opening", () => {
    const { wall, door, win } = house();
    const items = architecturePickItems({
      walls: [wall],
      windows: [{ win, wall }],
      doors: [{ door, wall }],
      levelElevationMm: 0,
    });
    expect(items.map((item) => item.id).sort()).toEqual(["d", "w", "wi"]);
    const wallProxy = items.find((item) => item.id === "w")!;
    expect(wallProxy.scale[0]).toBeCloseTo(4, 6);
  });
});
