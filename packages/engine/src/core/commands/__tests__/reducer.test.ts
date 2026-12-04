import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { safeParseHouseModel } from "@/core/model/schema";
import { HOST_DETACH_MM } from "@/core/model/geometry-fields";
import { createEmptyHouse } from "@/core/samples/empty";
import { isDoor, isWall } from "@/core/model/guards";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { architectureCommands } from "@/systems/architecture/commands";

const reduce = createReduce(architectureCommands);

function withWall(model: HouseModel, id = "wall_a") {
  const levelId = model.levels[0]!.id;
  return reduce(model, {
    type: "architecture.addWall",
    payload: {
      id,
      levelId,
      a: { x: 0, y: 0 },
      b: { x: 4000, y: 0 },
    },
  });
}

function addRaw(model: HouseModel, element: HouseElement): HouseModel {
  return reduce(model, { type: "element.add", payload: { element } });
}

describe("element.move", () => {
  it("translates a wall segment and a post position", () => {
    let model = withWall(createEmptyHouse());
    const levelId = model.levels[0]!.id;
    model = addRaw(model, {
      id: "post_1",
      kind: "post",
      systemId: "structure",
      levelId,
      position: { x: 1000, y: 500 },
      sizeMm: 90,
      heightMm: 2700,
      material: "timber",
    });
    model = reduce(model, { type: "element.move", payload: { id: "wall_a", dx: 100, dy: 50 } });
    const wall = model.elements["wall_a"];
    expect(wall && isWall(wall) && wall.a).toEqual({ x: 100, y: 50 });
    expect(wall && isWall(wall) && wall.b).toEqual({ x: 4100, y: 50 });

    model = reduce(model, { type: "element.move", payload: { id: "post_1", dx: 10, dy: -20 } });
    const post = model.elements["post_1"];
    expect(post && "position" in post && post.position).toEqual({ x: 1010, y: 480 });
  });

  it("translates polyline points and a/b endpoints", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = addRaw(empty, {
      id: "run_1",
      kind: "plumbing.run",
      systemId: "plumbing",
      levelId,
      points: [
        { x: 0, y: 0 },
        { x: 500, y: 0 },
        { x: 500, y: 200 },
      ],
    } as HouseElement);
    model = addRaw(model, {
      id: "beam_1",
      kind: "beam",
      systemId: "structure",
      levelId,
      a: { x: 0, y: 100 },
      b: { x: 2000, y: 100 },
      widthMm: 45,
      depthMm: 240,
      material: "lvl",
    });
    model = reduce(model, { type: "element.move", payload: { id: "run_1", dx: 30, dy: 40 } });
    const run = model.elements["run_1"] as unknown as { points: { x: number; y: number }[] };
    expect(run.points).toEqual([
      { x: 30, y: 40 },
      { x: 530, y: 40 },
      { x: 530, y: 240 },
    ]);
    model = reduce(model, { type: "element.move", payload: { id: "beam_1", dx: 0, dy: 15 } });
    const beam = model.elements["beam_1"] as unknown as { a: { x: number; y: number }; b: { x: number; y: number } };
    expect(beam.a).toEqual({ x: 0, y: 115 });
    expect(beam.b).toEqual({ x: 2000, y: 115 });
  });

  it("keeps a wall-hosted device hosted and clamps offset when moved along the wall", () => {
    let model = withWall(createEmptyHouse());
    const levelId = model.levels[0]!.id;
    model = addRaw(model, {
      id: "dev_1",
      kind: "electrical.device",
      systemId: "electrical",
      levelId,
      hostId: "wall_a",
      wallId: "wall_a",
      offsetMm: 800,
      position: { x: 800, y: 0 },
      deviceType: "receptacle",
    } as HouseElement);
    model = reduce(model, { type: "element.move", payload: { id: "dev_1", dx: 400, dy: 50 } });
    const rec = model.elements["dev_1"] as unknown as {
      wallId?: string;
      offsetMm?: number;
      position: { x: number; y: number };
    };
    expect(rec.wallId).toBe("wall_a");
    expect(rec.offsetMm).toBe(1200);
    expect(rec.position).toEqual({ x: 1200, y: 0 });
  });

  it("detaches a hosted device moved more than 400 mm off the wall", () => {
    let model = withWall(createEmptyHouse());
    const levelId = model.levels[0]!.id;
    model = addRaw(model, {
      id: "dev_1",
      kind: "electrical.device",
      systemId: "electrical",
      levelId,
      hostId: "wall_a",
      wallId: "wall_a",
      offsetMm: 800,
      position: { x: 800, y: 0 },
      deviceType: "receptacle",
    } as HouseElement);
    const dy = HOST_DETACH_MM + 10;
    model = reduce(model, { type: "element.move", payload: { id: "dev_1", dx: 0, dy } });
    const rec = model.elements["dev_1"] as unknown as {
      wallId?: string;
      offsetMm?: number;
      hostId?: string;
      position: { x: number; y: number };
    };
    expect(rec.wallId).toBeUndefined();
    expect(rec.offsetMm).toBeUndefined();
    expect(rec.hostId).toBeUndefined();
    expect(rec.position).toEqual({ x: 800, y: dy });
  });

  it("keeps doors hosted even when dragged far from the wall", () => {
    let model = withWall(createEmptyHouse());
    const levelId = model.levels[0]!.id;
    model = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "door_1", levelId, wallId: "wall_a", offsetMm: 800, widthMm: 900 },
    });
    model = reduce(model, { type: "element.move", payload: { id: "door_1", dx: 0, dy: 2000 } });
    const door = model.elements["door_1"];
    expect(door && isDoor(door) && door.wallId).toBe("wall_a");
    expect(door && isDoor(door) && door.offsetMm).toBe(800);
  });

  it("no-ops circuits and zones with no geometry", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = addRaw(empty, {
      id: "circ_1",
      kind: "electrical.circuit",
      systemId: "electrical",
      levelId,
      panelId: "p1",
      breakerAmps: 15,
      poles: 1,
      wireGauge: 14,
      protection: "none",
      label: "Lighting",
      slot: 1,
    } as HouseElement);
    const before = model.elements["circ_1"];
    model = reduce(model, { type: "element.move", payload: { id: "circ_1", dx: 100, dy: 100 } });
    expect(model.elements["circ_1"]).toBe(before);
  });

  it("moves hosted children when their wall translates", () => {
    let model = withWall(createEmptyHouse());
    const levelId = model.levels[0]!.id;
    model = addRaw(model, {
      id: "dev_1",
      kind: "electrical.device",
      systemId: "electrical",
      levelId,
      hostId: "wall_a",
      wallId: "wall_a",
      offsetMm: 800,
      position: { x: 800, y: 0 },
    } as HouseElement);
    model = reduce(model, { type: "element.move", payload: { id: "wall_a", dx: 0, dy: 200 } });
    const rec = model.elements["dev_1"] as unknown as {
      position: { x: number; y: number };
      offsetMm: number;
      wallId: string;
    };
    expect(rec.position).toEqual({ x: 800, y: 200 });
    expect(rec.offsetMm).toBe(800);
    expect(rec.wallId).toBe("wall_a");
  });
});

describe("element.remove cascade", () => {
  it("deletes hosted doors and devices with their wall", () => {
    let model = withWall(createEmptyHouse());
    const levelId = model.levels[0]!.id;
    model = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "door_1", levelId, wallId: "wall_a", offsetMm: 800 },
    });
    model = addRaw(model, {
      id: "dev_1",
      kind: "electrical.device",
      systemId: "electrical",
      levelId,
      hostId: "wall_a",
      wallId: "wall_a",
      offsetMm: 200,
      position: { x: 200, y: 0 },
    } as HouseElement);
    model = addRaw(model, {
      id: "zone_1",
      kind: "hvac.zone",
      systemId: "hvac",
      levelId,
      name: "Ground",
      roomIds: ["room_a"],
    } as HouseElement);
    model = reduce(model, { type: "element.remove", payload: { id: "wall_a" } });
    expect(model.elements["wall_a"]).toBeUndefined();
    expect(model.elements["door_1"]).toBeUndefined();
    expect(model.elements["dev_1"]).toBeUndefined();
    expect(model.elements["zone_1"]).toBeDefined();
  });

  it("scrubs known ref fields without deleting the referring element", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = addRaw(empty, {
      id: "fix_1",
      kind: "plumbing.fixture",
      systemId: "plumbing",
      levelId,
      position: { x: 100, y: 100 },
      fixtureType: "lavatory",
    } as HouseElement);
    model = addRaw(model, {
      id: "run_1",
      kind: "plumbing.run",
      systemId: "plumbing",
      levelId,
      points: [
        { x: 100, y: 100 },
        { x: 400, y: 100 },
      ],
      fromId: "fix_1",
      toId: "stack_1",
    } as HouseElement);
    model = addRaw(model, {
      id: "dev_1",
      kind: "electrical.device",
      systemId: "electrical",
      levelId,
      position: { x: 0, y: 0 },
      circuitId: "circ_1",
      controlledByIds: ["sw_1", "fix_1"],
    } as HouseElement);
    model = addRaw(model, {
      id: "zone_1",
      kind: "hvac.zone",
      systemId: "hvac",
      levelId,
      name: "Zone",
      roomIds: ["fix_1", "room_keep"],
      equipmentId: "fix_1",
    } as HouseElement);
    model = addRaw(model, {
      id: "stack_1",
      kind: "plumbing.stack",
      systemId: "plumbing",
      levelId,
      position: { x: 0, y: 0 },
      servesLevelIds: [levelId, "gone"],
    } as HouseElement);
    model = reduce(model, { type: "element.remove", payload: { id: "fix_1" } });
    expect(model.elements["fix_1"]).toBeUndefined();
    const run = model.elements["run_1"] as unknown as { fromId?: string; toId?: string };
    expect(run.fromId).toBeUndefined();
    expect(run.toId).toBe("stack_1");
    const dev = model.elements["dev_1"] as unknown as { controlledByIds?: string[] };
    expect(dev.controlledByIds).toEqual(["sw_1"]);
    const zone = model.elements["zone_1"] as unknown as { roomIds: string[]; equipmentId?: string };
    expect(zone.roomIds).toEqual(["room_keep"]);
    expect(zone.equipmentId).toBeUndefined();
  });
});

describe("unknown storey", () => {
  it("does not add a bedroom that names a missing storey, and the house still reads", () => {
    const empty = createEmptyHouse();
    const next = reduce(empty, {
      type: "architecture.addRoom",
      payload: {
        id: "gf_room_bedroom_2",
        levelId: "lvl_ground",
        name: "Bedroom 2",
        roomType: "bedroom",
        polygon: [
          { x: 20000, y: 200 },
          { x: 24000, y: 200 },
          { x: 24000, y: 4200 },
          { x: 20000, y: 4200 },
        ],
      },
    });
    expect(next).toBe(empty);
    expect(next.elements["gf_room_bedroom_2"]).toBeUndefined();
    expect(safeParseHouseModel(next).success).toBe(true);
  });

  it("adds the bedroom when the storey is the one the house has", () => {
    const empty = createEmptyHouse();
    const next = reduce(empty, {
      type: "architecture.addRoom",
      payload: {
        id: "room_ok",
        levelId: empty.levels[0]!.id,
        name: "Bedroom",
        roomType: "bedroom",
        polygon: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 3000 },
        ],
      },
    });
    expect(next.elements["room_ok"]?.levelId).toBe(empty.levels[0]!.id);
    expect(safeParseHouseModel(next).success).toBe(true);
  });
});

describe("elements.batch", () => {
  it("adds many elements with one elements map copy", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const add = Array.from({ length: 80 }, (_, i) => ({
      id: `post_${i}`,
      kind: "post",
      systemId: "structure",
      levelId,
      position: { x: i * 100, y: 0 },
      sizeMm: 90,
      heightMm: 2700,
      material: "timber",
    })) as HouseElement[];
    const model = reduce(empty, { type: "elements.batch", payload: { add } });
    expect(Object.keys(model.elements).filter((id) => id.startsWith("post_"))).toHaveLength(80);
    expect(model.elements["post_0"]).toEqual(add[0]);
  });

  it("rejects an incomplete wall and leaves the house unchanged", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduce(empty, {
      type: "elements.batch",
      payload: {
        add: [
          {
            id: "wall_bad",
            kind: "wall",
            levelId,
            a: { x: 0, y: 0 },
            b: { x: 4000, y: 0 },
            thicknessMm: 100,
            wallRole: "internal",
          } as HouseElement,
        ],
      },
    });
    expect(model).toBe(empty);
    expect(model.elements["wall_bad"]).toBeUndefined();
  });

  it("does not apply a mixed batch when one add is incomplete", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduce(empty, {
      type: "elements.batch",
      payload: {
        add: [
          {
            id: "post_ok",
            kind: "post",
            systemId: "structure",
            levelId,
            position: { x: 0, y: 0 },
            sizeMm: 90,
            heightMm: 2700,
            material: "timber",
          } as HouseElement,
          {
            id: "wall_bad",
            kind: "wall",
            levelId,
            a: { x: 0, y: 0 },
            b: { x: 4000, y: 0 },
            thicknessMm: 100,
            wallRole: "internal",
          } as HouseElement,
        ],
      },
    });
    expect(model).toBe(empty);
    expect(model.elements["post_ok"]).toBeUndefined();
  });
});

describe("house.updateSettings", () => {
  it("merges climate and units onto the model", () => {
    let model = createEmptyHouse();
    model = reduce(model, {
      type: "house.updateSettings",
      payload: { settings: { climate: "cold", units: "imperial" } },
    });
    expect(model.settings?.climate).toBe("cold");
    expect(model.settings?.units).toBe("imperial");
    expect(model.settings?.currency).toBe("USD");
    model = reduce(model, {
      type: "house.updateSettings",
      payload: { settings: { currency: "CAD" } },
    });
    expect(model.settings?.climate).toBe("cold");
    expect(model.settings?.currency).toBe("CAD");
  });
});
