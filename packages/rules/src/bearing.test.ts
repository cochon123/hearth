import type { BeamElement, DoorElement, PostElement, WallElement } from "@hearth/engine/src/core/model/elements";
import { isWall } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { describe, expect, it, vi } from "vitest";
import { sampleHouses } from "./defects/houses";
import { notCheckedKinds } from "./kinds";
import { buildLedger } from "./ledger";
import { NBC_BEAM_BEARING, recordById } from "./records";
import { describeObligation } from "@hearth/words/ledger";

vi.setConfig({ testTimeout: 60_000 });

const base = (): HouseModel => JSON.parse(JSON.stringify(sampleHouses().find((h) => h.id === "not-a-square")!.house)) as HouseModel;

interface Options {
  material?: BeamElement["material"];
  wallMm?: number;
  /** How far the beam is drawn past the wall's centreline, mm (negative: short of it). */
  intoWall?: number;
  post?: number;
  /** The post's height; by default it reaches the beam's underside. */
  postHeight?: number;
  /** The wall's height; by default as drawn. */
  wallHeight?: number;
  /** The angle of the beam to the wall's own direction, degrees; 90 is straight out of it. */
  angle?: number;
  /** The storey: the lowest (a floor above it) or the highest (a roof over it). */
  storey?: "lowest" | "highest";
}

/** A beam from the wall's middle out for 3 m to a post, on the lowest storey (a floor over it) unless told otherwise. */
function withBeam(o: Options = {}): { house: HouseModel; beam: string; wall: WallElement; level: HouseModel["levels"][number] } {
  const house = base();
  const levels = [...house.levels].sort((a, b) => a.elevationMm - b.elevationMm);
  const level = o.storey === "highest" ? levels[levels.length - 1]! : levels[0]!;
  const wall = Object.values(house.elements).filter(isWall).find((w) => w.levelId === level.id && w.wallRole === "external" && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) > 3500)!;
  const w = house.elements[wall.id] as WallElement;
  w.thicknessMm = o.wallMm ?? 200;
  if (o.wallHeight !== undefined) w.heightMm = o.wallHeight;
  const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  const ux = (w.b.x - w.a.x) / len, uy = (w.b.y - w.a.y) / len;
  const theta = ((o.angle ?? 90) * Math.PI) / 180;
  const dx = ux * Math.cos(theta) + -uy * Math.sin(theta);
  const dy = uy * Math.cos(theta) + ux * Math.sin(theta);
  const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
  const far = { x: mid.x + dx * 3000, y: mid.y + dy * 3000 };
  const a = { x: mid.x - dx * (o.intoWall ?? 0), y: mid.y - dy * (o.intoWall ?? 0) };
  const depth = 235;
  house.elements["t_post"] = { id: "t_post", kind: "post", systemId: "structure", levelId: level.id, position: far, sizeMm: o.post ?? 400, heightMm: o.postHeight ?? level.heightMm - depth, material: "timber" } as PostElement;
  house.elements["t_beam"] = { id: "t_beam", kind: "beam", systemId: "structure", levelId: level.id, a, b: far, widthMm: 89, depthMm: depth, material: o.material ?? "steel" } as BeamElement;
  return { house, beam: "t_beam", wall: w, level };
}
const bearingOf = (house: HouseModel, beam: string) => buildLedger(house).obligations.find((o) => o.kind === "structure.beam-bearing" && o.elementIds[0] === beam)!;
const asks = (o: { missing: { what: string }[] }) => o.missing.map((m) => m.what);

describe("the record, NBC(AE) 9.23.8.1.", () => {
  it("is the verified one, with the Article's number and the notes' numbers, and the pages where they were read", () => {
    expect(recordById("nbc-ae-2023/9.23.8.1")).toBe(NBC_BEAM_BEARING);
    expect(NBC_BEAM_BEARING.status).toBe("verified");
    expect(NBC_BEAM_BEARING.value).toEqual({ generalMm: 89, tableNotesMm: [76, 89, 114, 152] });
    for (const page of ["9-141", "9-500", "9-502", "9-504", "9-506"]) expect(NBC_BEAM_BEARING.where).toContain(page);
    expect(NBC_BEAM_BEARING.evidence).toContain("the bearing at end supports shall be not less than 89 mm long, except as stated in the notes to Span Tables 9.23.4.2.-H to 9.23.4.2.-K");
    expect(NBC_BEAM_BEARING.evidence).toContain("3-ply beams with supported lengths greater than 4.2 m require 152 mm bearing");
  });

  it("closes the kind for beams and leaves the joists and rafters, which the model does not hold, not checked", () => {
    const kinds = notCheckedKinds().map((n) => n.kind);
    expect(kinds).not.toContain("structure.beam-bearing");
    expect(kinds).toContain("structure.joist-bearing");
    expect(kinds).toHaveLength(16);
  });
});

describe("the bearing of a beam is measured on the drawing", () => {
  it("a steel beam seated 100 mm on a post and 15 mm into a 200 mm wall, which it clearly stops short of the middle of, fails the 89 mm of the Article", () => {
    const { house, beam } = withBeam({ material: "steel", wallMm: 200, intoWall: -85, post: 200 });
    const o = bearingOf(house, beam);
    expect(o.state).toBe("failed");
    expect(o.measured).toBe(15);
    expect(o.required).toBe(89);
    expect(o.basis.record).toBe("nbc-ae-2023/9.23.8.1");
    expect(o.detail.code).toBe("beam-bearing-short");
    expect(o.satisfy?.code).toBe("lengthen-beam-bearing");
    expect(describeObligation(o).join("\n")).toContain("NOT MET");
  });

  it("a beam drawn to the middle of a wall too thin to bear 89 mm even from its far face still fails", () => {
    const { house, beam } = withBeam({ material: "steel", wallMm: 75, intoWall: 0, post: 400 });
    const o = bearingOf(house, beam);
    expect(o.state).toBe("failed");
    expect(o.measured).toBe(38);
  });

  it("the same beam on a 200 mm post and drawn to the far face of a 300 mm wall bears 100 mm at the post and passes", () => {
    const { house, beam } = withBeam({ material: "steel", wallMm: 300, intoWall: 150, post: 200 });
    const o = bearingOf(house, beam);
    expect(o.measured).toBe(100);
    expect(o.state).toBe("proven");
    expect(o.provisional).toBe(false);
  });

  it("a timber beam clearly under 76 mm fails: no note to the span tables allows it", () => {
    const { house, beam } = withBeam({ material: "timber", wallMm: 200, intoWall: -85, post: 400 });
    const o = bearingOf(house, beam);
    expect(o.state).toBe("failed");
    expect(o.measured).toBe(15);
    expect(o.required).toBe(76);
  });

  it("a timber beam between 76 and 152 mm is a question: which note applies depends on plies and supported length, which the model does not hold", () => {
    const { house, beam } = withBeam({ material: "timber", wallMm: 300, intoWall: 150, post: 200 });
    const o = bearingOf(house, beam);
    expect(o.measured).toBe(100);
    expect(o.state).toBe("needs-input");
    expect(asks(o)).toEqual(["beam.plies-and-length"]);
    expect(describeObligation(o).join("\n")).toContain("76, 114 or 152");
  });

  it("a timber beam of 152 mm or more at both ends meets the largest of the notes, and passes", () => {
    const { house, beam } = withBeam({ material: "timber", wallMm: 300, intoWall: 150, post: 400 });
    const o = bearingOf(house, beam);
    expect(o.measured).toBe(200);
    expect(o.state).toBe("proven");
    expect(o.required).toBe(152);
  });

  it("a beam with both ends far from anything that carries load is left out by the importer, which owes it: a failed debt of the beam, not a bearing the building has no beam to measure", () => {
    const { house, beam } = withBeam({ material: "steel", post: 400 });
    const b = house.elements[beam] as BeamElement;
    b.a = { x: -50000, y: -50000 };
    b.b = { x: -47000, y: -50000 };
    const ledger = buildLedger(house);
    expect(ledger.obligations.some((o) => o.kind === "structure.beam-bearing" && o.elementIds[0] === beam)).toBe(false);
    const owed = ledger.obligations.find((o) => o.id === `house.element-kept:el:${beam}`)!;
    expect(owed.state).toBe("failed");
    expect(owed.detail.params.loss).toBe("beam.end-unsupported");
    expect(ledger.ready).toBe(false);
  });

  it("every house of the samples owes one obligation per beam, on a verified record, and the ledger is deterministic", () => {
    for (const h of sampleHouses().slice(0, 2)) {
      const l = buildLedger(h.house);
      const beams = Object.values(h.house.elements).filter((e) => e.kind === "beam").length;
      const mine = l.obligations.filter((o) => o.kind === "structure.beam-bearing");
      expect(mine).toHaveLength(beams);
      for (const o of mine) expect(o.basis.kind).toBe("code");
      expect(JSON.stringify(buildLedger(h.house).obligations.filter((o) => o.kind === "structure.beam-bearing"))).toBe(JSON.stringify(mine));
    }
  });
});

describe("how beams are drawn in Hearth: to the middle of the wall or post they rest on", () => {
  it("an end drawn to the middle of a 140 mm wall bears 70 mm on the drawing, and is a question, not a failure: the drawing shows half of what it bears", () => {
    const { house, beam } = withBeam({ material: "steel", wallMm: 140, intoWall: 0, post: 400 });
    const o = bearingOf(house, beam);
    expect(o.state).toBe("needs-input");
    expect(o.detail.code).toBe("beam-end-drawn-to-middle");
    expect(asks(o)).toEqual(["beam.end-drawn-to-middle"]);
    expect(o.measured).toBe(70);
  });

  it("an end drawn to the middle of a 140 mm post is a question too", () => {
    const { house, beam } = withBeam({ material: "steel", wallMm: 300, intoWall: 150, post: 140 });
    const o = bearingOf(house, beam);
    expect(o.state).toBe("needs-input");
    expect(o.detail.code).toBe("beam-end-drawn-to-middle");
    expect(o.measured).toBe(70);
  });

  it("an end drawn to the middle of a 200 mm wall bears 100 mm on the drawing, which is enough, so it passes", () => {
    const { house, beam } = withBeam({ material: "steel", wallMm: 200, intoWall: 0, post: 400 });
    const o = bearingOf(house, beam);
    expect(o.state).toBe("proven");
    expect(o.measured).toBe(100);
  });
});

describe("a support has to touch the beam's underside", () => {
  it("a post 100 mm tall is made as tall as the storey by the importer, which owes it: the drawing's 100 mm is not what is built", () => {
    const { house, beam } = withBeam({ material: "steel", wallMm: 300, intoWall: 150, post: 300, postHeight: 100 });
    const ledger = buildLedger(house);
    const owed = ledger.obligations.find((o) => o.id === "house.element-kept:el:t_post")!;
    expect(owed.state).toBe("failed");
    expect(owed.detail.params.loss).toBe("post.height-snapped");
    // the post that is built reaches the beam, and bears
    expect(bearingOf(house, beam).state).toBe("proven");
  });

  it.each(["lowest", "highest"] as const)("fails both structural debts when the wall ends 400 mm below the %s storey's beam", (storey) => {
    const { house, beam, level, wall } = withBeam({ material: "steel", wallMm: 300, intoWall: 150, post: 400, storey });
    wall.heightMm = level.heightMm - 235 - 400;
    const ledger = buildLedger(house);
    for (const kind of ["structure.beam-support", "structure.beam-bearing"]) {
      const debt = ledger.obligations.find((o) => o.id === `${kind}:el:${beam}`)!;
      expect(debt.state, kind).toBe("failed");
      expect(describeObligation(debt).join(" ")).toContain("400 mm");
    }
  });

  it("a post that reaches the beam does", () => {
    const { house, beam, level } = withBeam({ material: "steel", wallMm: 300, intoWall: 150, post: 300, postHeight: 2465 });
    expect(level.heightMm - 235).toBe(2465);
    expect(bearingOf(house, beam).state).toBe("proven");
  });

  it("another beam is not a seat: beams of one storey have one top, so crossing footprints do not show one resting on the other", () => {
    const { house, beam, level } = withBeam({ material: "steel", wallMm: 300, intoWall: 150, post: 400 });
    const b = house.elements[beam] as BeamElement;
    // a second beam whose end lies inside the first's footprint and whose other end rests on nothing else: only the first beam is under it
    const across = { x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 };
    const dx = (b.b.x - b.a.x), dy = (b.b.y - b.a.y);
    const len = Math.hypot(dx, dy);
    const nx = -dy / len, ny = dx / len;
    house.elements["t_beam2"] = { id: "t_beam2", kind: "beam", systemId: "structure", levelId: level.id, a: across, b: { x: across.x + nx * 3000, y: across.y + ny * 3000 }, widthMm: 200, depthMm: 235, material: "steel" } as BeamElement;
    house.elements["t_post2"] = { id: "t_post2", kind: "post", systemId: "structure", levelId: level.id, position: { x: across.x + nx * 3000, y: across.y + ny * 3000 }, sizeMm: 400, heightMm: level.heightMm - 235, material: "timber" } as PostElement;
    const o = bearingOf(house, "t_beam2");
    expect(o.state).toBe("needs-input");
    expect(o.detail.code).toBe("beam-on-beam");
    expect(asks(o)).toEqual(["beam.connection-to-beam"]);
  });
});

describe("openings in the wall under the beam's end", () => {
  const withOpening = (opening: Partial<DoorElement>, wallMm = 300): ReturnType<typeof withBeam> => {
    const w = withBeam({ material: "steel", wallMm, intoWall: wallMm / 2, post: 400 });
    const len = Math.hypot(w.wall.b.x - w.wall.a.x, w.wall.b.y - w.wall.a.y);
    w.house.elements["t_door"] = { id: "t_door", kind: "door", systemId: "architecture", levelId: w.level.id, wallId: w.wall.id, offsetMm: len / 2 - 500, widthMm: 1000, heightMm: w.level.heightMm, swing: "left", doorType: "single", ...opening } as DoorElement;
    return w;
  };

  it("a full-height opening right under the end leaves no wall to rest on: the end is a question, not 150 mm of verified bearing", () => {
    const { house, beam } = withOpening({});
    const o = bearingOf(house, beam);
    expect(o.state).toBe("needs-input");
    expect(o.detail.code).toBe("beam-end-over-opening");
    expect(asks(o)).toEqual(["beam.end-over-opening"]);
  });

  it("an opening with a header over it does not count as solid wall either: the drawing does not say that the header carries the beam", () => {
    const { house, beam } = withOpening({ heightMm: 2100 });
    expect(bearingOf(house, beam).state).toBe("needs-input");
  });

  it("the same wall with the opening moved away from the end bears as it did", () => {
    const { house, beam, wall } = withOpening({});
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    (house.elements["t_door"] as DoorElement).offsetMm = len / 2 + 1500;
    expect(bearingOf(house, beam).state).toBe("proven");
  });
});

describe("a beam leaving a wall at an angle, or lying along it", () => {
  it("a beam leaving the middle of a 300 mm wall at 20 degrees overlaps it by about 439 mm along its axis, and bears", () => {
    const { house, beam } = withBeam({ material: "steel", wallMm: 300, intoWall: 0, post: 400, angle: 20 });
    const o = bearingOf(house, beam);
    expect(o.state).toBe("proven");
    expect(o.measured as number).toBeGreaterThanOrEqual(200);
    // the wall's own seat is long: the beam is not asked to be 439 mm, but the wall is not thrown away as a seat
    const walls = buildLedger(house).obligations.filter((x) => x.id === o.id);
    expect(walls).toHaveLength(1);
  });

  it("a beam lying along a wall that reaches it rests along it: a wall under a beam is continuous support", () => {
    const house = base();
    const levels = [...house.levels].sort((a, b) => a.elevationMm - b.elevationMm);
    const wall = Object.values(house.elements).filter(isWall).find((w) => w.levelId === levels[0]!.id && w.wallRole === "external" && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) > 3500)!;
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    const ux = (wall.b.x - wall.a.x) / len, uy = (wall.b.y - wall.a.y) / len;
    (house.elements[wall.id] as WallElement).thicknessMm = 300;
    // no door or window in this wall: an opening under the beam would cut the support
    for (const [id, el] of Object.entries(house.elements)) if ((el.kind === "door" || el.kind === "window") && (el as DoorElement).wallId === wall.id) delete house.elements[id];
    house.elements["t_along"] = { id: "t_along", kind: "beam", systemId: "structure", levelId: wall.levelId, a: { x: wall.a.x + ux * 1000, y: wall.a.y + uy * 1000 }, b: { x: wall.a.x + ux * 3000, y: wall.a.y + uy * 3000 }, widthMm: 89, depthMm: 235, material: "steel" } as BeamElement;
    const o = bearingOf(house, "t_along");
    expect(o.state).toBe("proven");
    expect(o.measured as number).toBeGreaterThanOrEqual(2000);
  });
});

describe("only a beam that supports a floor is held to 9.23.8.1.", () => {
  it("a beam with nothing above it carries a roof: the Article is Beams to Support Floors, so it is a question and never proven", () => {
    const roof = withBeam({ material: "steel", wallMm: 300, intoWall: 150, post: 400, storey: "highest" });
    const o = bearingOf(roof.house, roof.beam);
    expect(o.state).toBe("needs-input");
    expect(o.detail.code).toBe("roof-beam");
    expect(asks(o)).toEqual(["beam.roof-rule"]);
    // the same beam on the lowest storey, under a floor, is measured
    const floor = withBeam({ material: "steel", wallMm: 300, intoWall: 150, post: 400, storey: "lowest" });
    expect(bearingOf(floor.house, floor.beam).state).toBe("proven");
  });
});
