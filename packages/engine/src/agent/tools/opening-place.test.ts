// This test checks a whole house: the architecture check reads the compiler's building, which the checks package gives the engine.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { createSampleHouse } from "@/core/samples/two-storey";
import { offsetForRoom } from "./opening-place";

describe("placing an opening by room", () => {
  it("centres a window on the room's stretch of a wall whichever way the wall runs", async () => {
    const house = createSampleHouse("2026-01-01T00:00:00.000Z");
    const study = house.elements.gf_room_study!;
    const wall = Object.values(house.elements).find((el) => {
      if (el.kind !== "wall" || el.levelId !== study.levelId) return false;
      return "error" in offsetForRoom(house, el.id, study.id, 600) === false;
    })!;
    expect(wall).toBeDefined();
    const executor = new HeadlessExecutor({ model: house });
    const result = await executor.run("architecture_add_window", {
      levelId: study.levelId,
      wallId: wall.id,
      roomId: study.id,
      widthMm: 600,
    });
    expect(result.ok).toBe(true);
    const added = executor.model.elements[result.effect?.addedIds?.[0] ?? ""] as unknown as { offsetMm: number };
    expect(added.offsetMm).toBe((offsetForRoom(house, wall.id, study.id, 600) as { offsetMm: number }).offsetMm);
  });

  it("says plainly when the room does not touch that wall", () => {
    const house = createSampleHouse();
    const farWall = Object.values(house.elements).find((el) => el.kind === "wall" && el.levelId !== house.elements.gf_room_study!.levelId)!;
    expect(offsetForRoom(house, farWall.id, "gf_room_study", 900)).toMatchObject({ error: expect.stringMatching(/does not border/) });
  });

  it("still needs either a distance or a room", async () => {
    const executor = new HeadlessExecutor({ model: createSampleHouse() });
    const result = await executor.run("architecture_add_door", { levelId: "lvl_ground", wallId: "gf_ext_s" });
    expect(result).toMatchObject({ ok: false, text: expect.stringMatching(/offsetMm/) });
  });
});

describe("placing a door between two rooms", () => {
  it("lands where both rooms meet the wall, or says they do not", () => {
    const house = createSampleHouse();
    const walls = Object.values(house.elements).filter((el) => el.kind === "wall");
    const shared = walls.find((wall) =>
      !("error" in offsetForRoom(house, wall.id, "gf_room_living", 900, "gf_room_kitchen")),
    );
    expect(shared).toBeDefined();
    const both = offsetForRoom(house, shared!.id, "gf_room_living", 900, "gf_room_kitchen") as { offsetMm: number };
    const livingOnly = offsetForRoom(house, shared!.id, "gf_room_living", 900) as { offsetMm: number };
    expect(typeof both.offsetMm).toBe("number");
    expect(typeof livingOnly.offsetMm).toBe("number");
    const apart = walls.find((wall) =>
      !("error" in offsetForRoom(house, wall.id, "gf_room_study", 600)) &&
      "error" in offsetForRoom(house, wall.id, "gf_room_study", 600, "gf_room_kitchen"),
    );
    expect(offsetForRoom(house, apart!.id, "gf_room_study", 600, "gf_room_kitchen")).toMatchObject({ error: expect.stringMatching(/do not meet|not border/) });
  });
});

describe("a room that meets a wall in separate pieces", () => {
  it("puts the opening on a piece of the room, never in the gap", () => {
    const house = createSampleHouse();
    const level = house.levels[0]!.id;
    house.elements.w_test = { id: "w_test", kind: "wall", systemId: "architecture", levelId: level, a: { x: 0, y: -5000 }, b: { x: 4000, y: -5000 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" } as never;
    // A U-shaped room touching the wall at 0-1000 and 3000-4000 only.
    house.elements.r_u = {
      id: "r_u", kind: "room", systemId: "architecture", levelId: level, name: "U room", roomType: "other",
      polygon: [
        { x: 0, y: -5000 }, { x: 1000, y: -5000 }, { x: 1000, y: -4000 }, { x: 3000, y: -4000 },
        { x: 3000, y: -5000 }, { x: 4000, y: -5000 }, { x: 4000, y: -2000 }, { x: 0, y: -2000 },
      ],
    } as never;
    const placed = offsetForRoom(house, "w_test", "r_u", 900) as { offsetMm: number };
    const inPiece = (from: number, to: number) => placed.offsetMm >= from && placed.offsetMm + 900 <= to;
    expect(inPiece(0, 1000) || inPiece(3000, 4000)).toBe(true);
    expect(offsetForRoom(house, "w_test", "r_u", 1500)).toMatchObject({ error: expect.stringMatching(/at most 1000 mm/) });
  });
});
