import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { PANEL_MOUNT_HEIGHT_MM } from "./catalog";
import type { ElectricalDeviceElement, ElectricalPanelElement, ElectricalWireRunElement } from "./elements";
import { cableRunHeightMm, clipSegToLevel, wireRunSegments3D } from "./geometry";

function houseWith(
  els: Array<ElectricalPanelElement | ElectricalDeviceElement | ElectricalWireRunElement>,
  opts?: { extraLevel?: boolean; groundId?: string },
): HouseModel {
  const empty = createEmptyHouse();
  const ground = {
    ...empty.levels[0]!,
    id: opts?.groundId ?? empty.levels[0]!.id,
  };
  const levels = opts?.extraLevel
    ? [
        ground,
        { id: "lvl_up", name: "Level 1", elevationMm: ground.heightMm, heightMm: 2700, order: 1 },
      ]
    : [ground];
  const elements: HouseModel["elements"] = {};
  for (const el of els) elements[el.id] = { ...el, levelId: el.levelId === "lvl_ground" ? ground.id : el.levelId };
  return { ...empty, levels, elements };
}

function panel(id: string, x: number, y: number, levelId = "lvl_ground"): ElectricalPanelElement {
  return {
    id,
    kind: "electrical.panel",
    systemId: "electrical",
    levelId,
    position: { x, y },
    mainAmps: 200,
    spaces: 40,
    name: "Main panel",
  };
}

function device(
  id: string,
  x: number,
  y: number,
  mountHeightMm: number,
  opts?: { circuitId?: string; levelId?: string },
): ElectricalDeviceElement {
  return {
    id,
    kind: "electrical.device",
    systemId: "electrical",
    levelId: opts?.levelId ?? "lvl_ground",
    deviceType: "receptacle",
    position: { x, y },
    mountHeightMm,
    wattsOrVa: 180,
    circuitId: opts?.circuitId,
  };
}

function wire(
  points: { x: number; y: number }[],
  opts?: { fromId?: string; toId?: string; circuitId?: string; levelId?: string; id?: string },
): ElectricalWireRunElement {
  return {
    id: opts?.id ?? "wire_1",
    kind: "electrical.wire-run",
    systemId: "electrical",
    levelId: opts?.levelId ?? "lvl_ground",
    points,
    gauge: 14,
    cableType: "NM-B 14/2",
    fromId: opts?.fromId,
    toId: opts?.toId,
    circuitId: opts?.circuitId,
  };
}

function zs(segs: { az: number; bz: number }[]): number[] {
  return [...new Set(segs.flatMap((s) => [s.az, s.bz]))].sort((a, b) => a - b);
}

describe("wireRunSegments3D", () => {
  it("runs in the ceiling void with a drop to a receptacle", () => {
    const model = houseWith([
      panel("panel_1", 0, 0),
      device("dev_1", 2000, 0, 300, { circuitId: "circ_1" }),
      wire(
        [
          { x: 0, y: 0 },
          { x: 2000, y: 0 },
        ],
        { fromId: "panel_1", toId: "dev_1", circuitId: "circ_1" },
      ),
    ]);
    const segs = wireRunSegments3D(model.elements.wire_1 as ElectricalWireRunElement, model);
    const runZ = cableRunHeightMm(2700);
    expect(zs(segs)).toEqual([300, PANEL_MOUNT_HEIGHT_MM, runZ].sort((a, b) => a - b));
    expect(segs.some((s) => s.az === runZ && s.bz === runZ)).toBe(true);
    expect(segs.some((s) => (s.az === 300 || s.bz === 300) && (s.ax === 2000 || s.bx === 2000))).toBe(true);
  });

  it("keeps a mid-run device as a stub, not a U-turn in the ceiling run", () => {
    const model = houseWith([
      panel("panel_1", 0, 0),
      device("dev_1", 1000, 0, 300, { circuitId: "circ_1" }),
      device("dev_2", 2000, 0, 300, { circuitId: "circ_1" }),
      wire(
        [
          { x: 0, y: 0 },
          { x: 1000, y: 0 },
          { x: 2000, y: 0 },
        ],
        { fromId: "panel_1", toId: "dev_2", circuitId: "circ_1" },
      ),
    ]);
    const segs = wireRunSegments3D(model.elements.wire_1 as ElectricalWireRunElement, model);
    const runZ = cableRunHeightMm(2700);
    const atMid = segs.filter((s) => s.ax === 1000 && s.ay === 0 && s.bx === 1000 && s.by === 0);
    expect(atMid).toHaveLength(1);
    expect(atMid[0]).toMatchObject({ az: runZ, bz: 300 });
  });

  it("does not invent an upper-storey route or a device drop when only a ground route exists", () => {
    const model = houseWith(
      [
        panel("panel_1", 0, 0),
        device("dev_up", 2000, 0, 300, { circuitId: "circ_1", levelId: "lvl_up" }),
        wire(
          [
            { x: 0, y: 0 },
            { x: 2000, y: 0 },
          ],
          { fromId: "panel_1", toId: "dev_up", circuitId: "circ_1" },
        ),
      ],
      { extraLevel: true },
    );
    const segs = wireRunSegments3D(model.elements.wire_1 as ElectricalWireRunElement, model);
    const groundCeil = cableRunHeightMm(2700);
    const upperCeil = 2700 + groundCeil;
    expect(zs(segs)).not.toContain(upperCeil);
    expect(zs(segs)).not.toContain(2700 + 300);
    expect(zs(segs)).toContain(PANEL_MOUNT_HEIGHT_MM);
    expect(segs.some(s => s.az === groundCeil && s.bz === groundCeil)).toBe(true);
  });

  it("stays in the ceiling when the run has no terminals", () => {
    const model = houseWith([
      wire([
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
        { x: 1000, y: 800 },
      ]),
    ]);
    const segs = wireRunSegments3D(model.elements.wire_1 as ElectricalWireRunElement, model);
    const runZ = cableRunHeightMm(2700);
    expect(segs.length).toBeGreaterThanOrEqual(2);
    expect(zs(segs).every((z) => z === runZ)).toBe(true);
  });
});

describe("clipSegToLevel", () => {
  it("keeps a ceiling run on its storey and drops a riser across the slab", () => {
    const horiz = { ax: 0, ay: 0, az: 5320, bx: 2000, by: 0, bz: 5320 };
    expect(clipSegToLevel(horiz, 0, 2700)).toBeNull();
    expect(clipSegToLevel(horiz, 2700, 2700)).toEqual(horiz);
    const riser = { ax: 0, ay: 0, az: 1100, bx: 0, by: 0, bz: 5320 };
    const ground = clipSegToLevel(riser, 0, 2700);
    const upper = clipSegToLevel(riser, 2700, 2700);
    expect(ground?.az).toBe(1100);
    expect(ground?.bz).toBe(2700);
    expect(upper?.az).toBe(2700);
    expect(upper?.bz).toBe(5320);
  });
});
