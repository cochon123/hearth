import { describe, expect, it } from "vitest";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { finishesFor } from "@/systems/finishes/catalog";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { buildSampleHouse } from "@/systems/sample";
import { resolveWallFaceRoom } from "@/agent/tools/finish-words";
import { colorPanelFor, finishPanelFor } from "./panel-presets";

describe("explore panel presets", () => {
  it("offers a bed's bedding cloth only, and shows no pick when the saved one does not fit", () => {
    const house = buildSampleHouse();
    const levelId = house.levels[0]!.id;
    house.elements = {
      ...house.elements,
      bed_1: { id: "bed_1", kind: "furnishings.object", systemId: "furnishings", levelId, objectType: "bed-queen", position: { x: 2000, y: 2000 }, rotation: 0, widthMm: 1600, depthMm: 2100, heightMm: 500, elevationMm: 0 },
      glassy: { id: "glassy", kind: "finishes.finish", systemId: "finishes", levelId, hostId: "bed_1", surface: "accent", materialId: "glass-clear" },
    } as typeof house.elements;
    const panel = finishPanelFor(house, { elementId: "bed_1", surface: "accent" });
    expect(panel.controls[0]).toMatchObject({ placement: "furniture", options: ["fabric-linen", "fabric-velvet", "fabric-boucle"] });
    expect(panel.controls[0]).toHaveProperty("value", undefined);
  });

  it("names the clicked room on a wall shared by adjacent rooms", () => {
    const house = buildSampleHouse();
    const wall = Object.values(house.elements).find(isWall)!;
    const room = Object.values(house.elements).find(isRoom)!;
    house.elements = {
      wall: { ...wall, id: "wall", a: { x: 0, y: 0 }, b: { x: 8000, y: 0 }, thicknessMm: 100 },
      bath: { ...room, id: "bath", levelId: wall.levelId, name: "Bath", roomType: "bathroom", polygon: [{ x: 0, y: 50 }, { x: 4000, y: 50 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] },
      bed: { ...room, id: "bed", levelId: wall.levelId, name: "Bedroom", roomType: "bedroom", polygon: [{ x: 4000, y: 50 }, { x: 8000, y: 50 }, { x: 8000, y: 3000 }, { x: 4000, y: 3000 }] },
    };
    const panel = finishPanelFor(house, { elementId: "wall", surface: "right", point: [6, 0.5, 0.05] });
    expect(panel.title).toBe("Bedroom wall");
    expect(panel.controls[0]).toMatchObject({ value: "paint-matte", placement: "interior-wall" });
    expect(panel.controls[1]).toMatchObject({ bind: { commands: [{ payload: { hostId: "bed" } }] } });
  });

  it("colours a wall face and offers the whole room", () => {
    const house = buildSampleHouse();
    const wall = Object.values(house.elements).find((el) => {
      if (!isWall(el)) return false;
      return resolveWallFaceRoom(house, el.id, "left") || resolveWallFaceRoom(house, el.id, "right");
    });
    expect(wall && isWall(wall)).toBe(true);
    if (!wall || !isWall(wall)) return;
    const side = resolveWallFaceRoom(house, wall.id, "left") ? "left" : "right";
    const roomId = resolveWallFaceRoom(house, wall.id, side);
    const panel = colorPanelFor(house, { elementId: wall.id, surface: side });
    expect(panel.createdBy).toBe("person");
    expect(panel.controls.map((control) => control.id)).toEqual(["colour", "whole-room"]);
    const face = panel.controls[0];
    const room = panel.controls[1];
    expect(face?.type).toBe("color");
    expect(room?.type).toBe("color");
    if (face?.type !== "color" || face.bind.kind !== "commands") return;
    if (room?.type !== "color" || room.bind.kind !== "commands") return;
    expect(face.bind.commands[0]).toMatchObject({
      type: "finishes.set",
      payload: { hostId: wall.id, surface: side, color: "$value" },
    });
    expect(room.bind.commands[0]).toMatchObject({
      type: "finishes.set",
      payload: { hostId: roomId, surface: "walls", color: "$value" },
    });
  });

  it("opens the clicked wall band and preserves its height and the floor's lay direction", () => {
    const model = buildSampleHouse();
    const wall = Object.values(model.elements).find(el => isWall(el) && (["left", "right"] as const).some(side => createFinishResolver(model).surface(el.id, side).length > 1));
    expect(wall && isWall(wall)).toBe(true);
    if (!wall || !isWall(wall)) return;
    const side = createFinishResolver(model).surface(wall.id, "left").length > 1 ? "left" : "right";
    const level = model.levels.find(level => level.id === wall.levelId)!;
    const stack = createFinishResolver(model).surface(wall.id, side);
    const upper = colorPanelFor(model, { elementId: wall.id, surface: side, point: [(wall.a.x + wall.b.x) / 2000, level.elevationMm / 1000 + 2.6, (wall.a.y + wall.b.y) / 2000] });
    const colour = upper.controls[0];
    expect(colour?.type).toBe("color");
    if (colour?.type !== "color" || colour.bind.kind !== "commands") return;
    expect(colour.bind.commands[0]?.payload).toMatchObject({ materialId: stack.at(-1)?.materialId });
    const lower = colorPanelFor(model, { elementId: wall.id, surface: side, point: [(wall.a.x + wall.b.x) / 2000, level.elevationMm / 1000 + .2, (wall.a.y + wall.b.y) / 2000] });
    const lowerControl = lower.controls[0];
    if (lowerControl?.type !== "color" || lowerControl.bind.kind !== "commands") return;
    expect(lowerControl.bind.commands[0]?.payload).toMatchObject({ upToMm: stack[0]?.upToMm });
    const room = Object.values(model.elements).find(isRoom)!;
    model.elements.finish = { id: "finish", kind: "finishes.finish", systemId: "finishes", levelId: room.levelId, hostId: room.id, surface: "floor", materialId: "wood-oak", rotationDeg: 37 };
    const floor = finishPanelFor(model, { elementId: room.id, surface: "floor" }).controls[0];
    if (floor?.type !== "finish" || floor.bind.kind !== "commands") return;
    expect(floor.bind.commands[0]?.payload).toMatchObject({ rotationDeg: 37 });
  });

  it("offers only materials that fit a door, a window and a floor", () => {
    const house = buildSampleHouse();
    const door = Object.values(house.elements).find(isDoor);
    const windowEl = Object.values(house.elements).find(isWindow);
    const room = Object.values(house.elements).find(isRoom);
    expect(door && windowEl && room).toBeTruthy();
    const doorPanel = finishPanelFor(house, { elementId: door!.id, surface: "leaf" });
    const windowPanel = finishPanelFor(house, { elementId: windowEl!.id, surface: "frame" });
    const floorPanel = finishPanelFor(house, { elementId: room!.id, surface: "floor" });
    const leaf = doorPanel.controls[0];
    const frame = windowPanel.controls[0];
    const floor = floorPanel.controls[0];
    expect(leaf?.type).toBe("finish");
    expect(frame?.type).toBe("finish");
    expect(floor?.type).toBe("finish");
    if (leaf?.type !== "finish" || frame?.type !== "finish" || floor?.type !== "finish") return;
    expect(leaf.placement).toBe("leaf");
    expect(frame.placement).toBe("frame");
    expect(floor.placement).toBe("floor");
    expect(leaf.options).toEqual(finishesFor("leaf"));
    expect(floor.options?.includes("carpet")).toBe(true);
    expect(frame.options?.includes("carpet")).toBe(false);
    expect(floorPanel.controls.some((control) => control.id === "whole-room")).toBe(false);
  });
});
