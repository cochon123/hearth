import { describe, expect, it } from "vitest";
import { resolveWallFaceRoom } from "@/agent/tools/finish-words";
import { isRoom, isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import { buildSampleHouse } from "@/systems/sample";
import type { ExploreHit } from "../contracts";
import { roomName } from "./labels";
import { readVisit } from "@hearth/scene";
import { compiledFor } from "../build/compiled-sync";
import { currentFinish, describePicked, goToGroups, mainRoomOfVisit, thingLabel } from "./labels";
import type { VisitThing } from "@hearth/scene";
import { CHANGED_WORDS } from "./labels.golden.test";

const house: HouseModel = buildSampleHouse();
const visit = readVisit(compiledFor(house));

function hit(elementId: string, extra: Partial<ExploreHit> = {}): ExploreHit {
  return { elementId, point: [0, 1.2, 0], distanceM: 2, ...extra };
}

describe("goToGroups", () => {
  it("lists every room under its storey, top storey first", () => {
    const groups = goToGroups(visit);
    expect(groups.length).toBeGreaterThan(1);
    expect(groups[0]!.name).toBe(house.levels.at(-1)!.name);
    const listed = groups.flatMap((g) => g.rooms.map((r) => r.id));
    for (const room of Object.values(house.elements).filter(isRoom)) expect(listed).toContain(room.id);
  });

  it("picks a living space, not the stairwell, to land in on a storey", () => {
    const level = house.levels[0]!;
    const id = mainRoomOfVisit(readVisit(compiledFor(house)), level.id);
    expect(id).not.toBeNull();
    expect(house.elements[id!]).toMatchObject({ kind: "room" });
  });
});

describe("describePicked", () => {
  it("says which room a wall face looks into", () => {
    const wall = Object.values(house.elements).find((el) => isWall(el) && resolveWallFaceRoom(house, el.id, "left"));
    expect(wall).toBeTruthy();
    const roomId = resolveWallFaceRoom(house, wall!.id, "left")!;
    const described = describePicked(visit, hit(wall!.id, { surface: "left" }));
    expect(described.title).toBe("Wall");
    expect(described.detail).toBe(`faces the ${roomName(house.elements[roomId] as Parameters<typeof roomName>[0])}`);
    expect(described.faceRoomId).toBe(roomId);
    expect(described.placement).toBe("interior-wall");
  });

  it("calls a room's floor Floor, with the room's name", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    const described = describePicked(visit, hit(room.id, { surface: "floor" }));
    expect(described.title).toBe("Floor");
    expect(described.detail).toBe(roomName(room));
    expect(described.placement).toBe("floor");
  });

  it("uses the furniture's own name", () => {
    const piece = Object.values(house.elements).find((el) => el.kind === "furnishings.object");
    expect(piece).toBeTruthy();
    const described = describePicked(visit, hit(piece!.id, { surface: "body" }));
    expect(described.kind).toBe("furniture");
    expect(described.title.length).toBeGreaterThan(0);
    expect(described.placement).toBe("furniture");
  });

  it("calls windows and doors by their plain name", () => {
    const window = Object.values(house.elements).find((el) => el.kind === "window")!;
    const door = Object.values(house.elements).find((el) => el.kind === "door")!;
    expect(describePicked(visit, hit(window.id)).title).toBe("Window");
    expect(describePicked(visit, hit(door.id)).title).toBe("Door");
  });

  it("leaves the ground without a finish to change", () => {
    const described = describePicked(visit, hit("site:ground"));
    expect(described.title).toBe("Ground");
    expect(described.placement).toBeNull();
  });
});

describe("what a thing nobody named is called", () => {
  const thing = (kind: VisitThing["kind"], catalogue: string | null, system: string | null = null): VisitThing => ({ id: "x", kind, catalogue, system, name: null, levelId: null });

  it("is its catalogue entry's plain label, one for each of the words that changed", () => {
    const made: Record<string, VisitThing> = {
      "electrical.panel": thing("fitting", "panel", "electrical"),
      "electrical.wire-run": thing("line", "nm-b-12-2", "electrical"),
      "plumbing.stack": thing("stack", null),
      "hvac.thermostat": thing("fitting", "thermostat", "hvac"),
    };
    for (const key of Object.keys(CHANGED_WORDS)) {
      const [kind, type] = key.split(":");
      if (made[key]) continue;
      if (kind === "hvac.equipment" || kind === "hvac.register") made[key] = thing("fitting", type!, "hvac");
      else if (kind === "hvac.duct") made[key] = thing("line", type!, "hvac");
      else if (kind === "plumbing.run") made[key] = thing("pipe", type!);
      else if (kind === "electrical.device") made[key] = thing("fitting", type!, "electrical");
      else if (kind === "plumbing.fixture") made[key] = thing("fixture", type!);
    }
    for (const [key, [, now]] of Object.entries(CHANGED_WORDS)) expect(thingLabel(made[key]!), key).toBe(now);
  });

  // a plain label starts with a capital and is not an id (an id is lower case, with hyphens and no spaces)
  const plain = (label: string) => /^[A-Z]/.test(label) && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(label);
  it("never shows a catalogue id, for any device, fixture, equipment, register or duct the catalogues have", () => {
    for (const c of ["receptacle", "gfci-receptacle", "receptacle-20a", "usb-receptacle", "switch", "three-way-switch", "dimmer", "ceiling-light", "recessed-light", "pendant", "wall-sconce", "fan", "smoke-detector", "co-detector", "doorbell", "thermostat", "exterior-light", "range-outlet", "dryer-outlet", "ev-charger", "disconnect"]) expect(thingLabel(thing("fitting", c, "electrical")), c).toSatisfy(plain);
    for (const c of ["toilet", "lavatory", "kitchen-sink", "shower", "bathtub", "dishwasher", "washing-machine", "water-heater", "hose-bib", "utility-sink", "floor-drain", "water-service", "sewer-connection"]) expect(thingLabel(thing("fixture", c)), c).toSatisfy(plain);
    for (const c of ["air-handler", "furnace", "heat-pump-outdoor", "mini-split-indoor", "mini-split-outdoor", "erv", "exhaust-fan", "range-hood", "supply-floor", "supply-ceiling", "supply-wall", "return-wall", "return-ceiling"]) expect(thingLabel(thing("fitting", c, "hvac")), c).toSatisfy(plain);
    // a kind nothing knows is a plain word too, not the id
    expect(thingLabel(thing("fitting", "flux-capacitor", "hvac"))).toBe("Heating and cooling fitting");
    expect(thingLabel(thing("fitting", "flux-capacitor", "electrical"))).toBe("Electrical fitting");
  });
});

describe("currentFinish", () => {
  it("reads the finish on a wall face in plain words", () => {
    const wall = Object.values(house.elements).find((el) => isWall(el) && resolveWallFaceRoom(house, el.id, "left"))!;
    const finish = currentFinish(house, hit(wall.id, { surface: "left" }));
    expect(finish?.label).toBeTruthy();
    expect(finish?.color).toMatch(/^#/);
  });

  it("has nothing to say when no surface was hit", () => {
    expect(currentFinish(house, hit("anything"))).toBeNull();
  });
});
