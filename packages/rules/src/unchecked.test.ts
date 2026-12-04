import { distanceToPolygonBoundary } from "@hearth/engine/src/core/geometry/polygons";
import { isDoor, isRoom, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import type { RoomElement, WallElement, WindowElement } from "@hearth/engine/src/core/model/elements";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { describe, expect, it, vi } from "vitest";
import { sampleHouses } from "./defects/houses";
import { ALL_KINDS, notCheckedKinds } from "./kinds";
import { buildLedger } from "./ledger";
import { OWNER_QUESTIONS } from "./generators/professional";
import { NBC_GUARDS, NPC_STATIC_PRESSURE, recordById } from "./records";
import { actionFor } from "./scoreboard";
import { describeObligation } from "@hearth/words/ledger";
import type { Obligation } from "./types";

// A sweep over the sample houses: 20 to 40 s on a quiet machine, 62 s with three runs and other agents on it, and the check is what it asserts, not the time: five minutes is a stall, not a failure.
vi.setConfig({ testTimeout: 300_000 });

const clone = (h: HouseModel): HouseModel => JSON.parse(JSON.stringify(h)) as HouseModel;
const nas = () => clone(sampleHouses().find((h) => h.id === "not-a-square")!.house);
const of = (l: ReturnType<typeof buildLedger>, kind: string): Obligation[] => l.obligations.filter((o) => o.kind === kind);

describe("the kinds that are left unchecked", () => {
  it("are the 16 that nothing here can check (two with a clause the model cannot yet answer, fourteen that are Hearth's own), and the other ten of the original 26 now raise an obligation", () => {
    expect(notCheckedKinds().map((n) => n.kind)).toEqual([
      "structure.joist-bearing",
      "envelope.continuity",
      "buildable.stock-size",
      "buildable.catalogue-item",
      "buildable.install-path",
      "consistency.views-agree",
      "documented.dimensions-close",
      "documented.sections",
      "documented.assembly-schedule",
      "documented.framing-plan",
      "documented.beam-lintel-schedule",
      "documented.foundation-plan",
      "documented.door-window-schedule",
      "documented.service-layouts",
      "documented.cut-and-material-list",
      "documented.no-placeholders",
    ]);
    expect(ALL_KINDS).toContain("stair.guard");
  });
});

describe("guards, NBC(AE) 9.8.8.1.", () => {
  it("its record is the verified one, with the numbers of the clause", () => {
    expect(recordById("nbc-ae-2023/9.8.8.1")).toBe(NBC_GUARDS);
    expect(NBC_GUARDS.status).toBe("verified");
    expect(NBC_GUARDS.where).toContain("9-29");
    expect(NBC_GUARDS.value).toMatchObject({ dropMm: 600, windowSillOverMm: 900, windowGroundUnderMm: 1800, limitedOpeningMm: 100 });
  });

  it("every window on an outside wall owes protection from a fall: proven when its sill is over 900 or its head is under 1 800 above the ground, else a question, never a pass", () => {
    const house = nas();
    const level = (id: string) => house.levels.find((l) => l.id === id)!;
    const windows = Object.values(house.elements).filter(isWindow).filter((w) => (house.elements[w.wallId] as { wallRole?: string } | undefined)?.wallRole === "external");
    expect(windows.length).toBeGreaterThan(3);
    const l = buildLedger(house);
    const mine = new Map(of(l, "stair.guard").map((o) => [o.elementIds[0]!, o]));
    for (const w of windows) {
      const o = mine.get(w.id)!;
      expect(o, w.id).toBeDefined();
      const head = level(w.levelId).elevationMm + w.sillHeightMm + w.heightMm;
      if (o.detail.code === "glazing-over-stairs") {
        // glass over a stair is Sentence (7), not (5): never a proof
        expect(o.state, w.id).toBe("needs-input");
        continue;
      }
      if (w.sillHeightMm > 900 || head < 1800) expect(o.state, w.id).toBe("proven");
      else {
        expect(o.state, w.id).toBe("needs-input");
        expect(o.missing.map((m) => m.what)).toEqual(["window.fall-protection"]);
      }
      expect(o.basis.record).toBe("nbc-ae-2023/9.8.8.1");
      expect(o.provisional).toBe(false);
    }
    // an upper window with a low sill asks, a high one passes, a low one near the ground passes: the same window, three heights
    const overStair = new Set(of(l, "stair.guard").filter((o) => o.detail.code === "glazing-over-stairs").map((o) => o.elementIds[0]));
    const up = windows.find((w) => level(w.levelId).elevationMm > 1800 && !overStair.has(w.id))!;
    const sillOf = (sill: number, heightMm = 1000) => {
      const h = clone(house);
      Object.assign(h.elements[up.id] as WindowElement, { sillHeightMm: sill, heightMm });
      return of(buildLedger(h), "stair.guard").find((o) => o.elementIds[0] === up.id)!;
    };
    expect(sillOf(600).state).toBe("needs-input");
    expect(sillOf(900).state).toBe("needs-input");
    expect(sillOf(901).state).toBe("proven");
    expect(describeObligation(sillOf(600)).join("\n")).toContain("guard");
  });

  it("an outside door over a drop of more than 600 mm asks for a guard or a catch; one at the ground does not", () => {
    const house = nas();
    const door = Object.values(house.elements).filter(isDoor).find((d) => d.doorType !== "opening" && (house.elements[d.wallId] as { wallRole?: string } | undefined)?.wallRole === "external")!;
    expect(door).toBeDefined();
    const at = (elevation: number) => {
      const h = clone(house);
      h.levels.find((lv) => lv.id === door.levelId)!.elevationMm = elevation;
      return of(buildLedger(h), "stair.guard").find((o) => o.elementIds[0] === door.id)!;
    };
    expect(at(0).state).toBe("proven");
    expect(at(600).state).toBe("proven");
    const high = at(1200);
    expect(high.state).toBe("needs-input");
    expect(high.missing[0]!.what).toBe("door.fall-protection");
  });

  it("a stair between storeys more than 600 mm apart is never proven protected by the walls round its room: walls of any height, with any opening, with any gap, make no difference", () => {
    const house = nas();
    const stairRoomIds = Object.values(house.elements).filter(isRoom).filter((r) => r.roomType === "stair").map((r) => r.id);
    expect(stairRoomIds.length).toBeGreaterThan(0);
    const near = (h: HouseModel) => {
      const rooms = Object.values(h.elements).filter(isRoom).filter((r) => r.roomType === "stair");
      return Object.values(h.elements).filter(isWall).filter((w) => rooms.some((r) => r.levelId === w.levelId && distanceToPolygonBoundary({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }, r.polygon) <= w.thicknessMm / 2 + 250));
    };
    expect(near(house).length).toBeGreaterThan(0);
    const states = (h: HouseModel) => of(buildLedger(h), "stair.guard").filter((o) => o.id.startsWith("stair.guard:stairs:"));
    const variants: Record<string, (h: HouseModel) => void> = {
      "as drawn": () => {},
      "enclosing walls only 100 mm high": (h) => { for (const w of near(h)) w.heightMm = 100; },
      "a 1 000 mm opening in the enclosure": (h) => {
        const w = near(h).find((x) => Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y) > 1500)!;
        h.elements["hole"] = { id: "hole", kind: "door", systemId: "architecture", levelId: w.levelId, wallId: w.id, offsetMm: 200, widthMm: 1000, heightMm: 2100, swing: "left", doorType: "opening" } as never;
      },
      "a 320 mm gap between wall segments": (h) => {
        const w = near(h).find((x) => Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y) > 1500)!;
        const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
        const ux = (w.b.x - w.a.x) / len, uy = (w.b.y - w.a.y) / len;
        const cut = len / 2;
        h.elements[w.id] = { ...w, b: { x: w.a.x + ux * (cut - 160), y: w.a.y + uy * (cut - 160) } } as never;
        h.elements["w_rest"] = { ...w, id: "w_rest", a: { x: w.a.x + ux * (cut + 160), y: w.a.y + uy * (cut + 160) } } as never;
      },
      "a stair room wider than its flight: 700 mm of room beside the flight": (h) => {
        for (const r of Object.values(h.elements).filter(isRoom) as RoomElement[]) if (r.roomType === "stair") { const cx = r.polygon.reduce((n, p) => n + p.x, 0) / r.polygon.length; r.polygon = r.polygon.map((p) => ({ ...p, x: p.x > cx ? p.x + 700 : p.x })); }
      },
    };
    for (const [name, change] of Object.entries(variants)) {
      const h = clone(house);
      change(h);
      const stairs = states(h);
      expect(stairs.length, name).toBeGreaterThan(0);
      for (const o of stairs) {
        expect(o.state, name).toBe("needs-input");
        expect(o.detail.code, name).toBe("stair-sides-unproven");
        expect(o.missing[0]!.what).toBe("stair.guard");
      }
      for (const o of buildLedger(h).obligations) expect(o.detail.code, name).not.toBe("stair-walled-in");
    }
  });

  it("a stair between storeys 600 mm apart or less has no drop of more than 600 mm and needs no guard", () => {
    const house = nas();
    const [low, high] = [...house.levels].sort((x, y) => x.elevationMm - y.elevationMm);
    high!.elevationMm = low!.elevationMm + 500;
    const stairs = of(buildLedger(house), "stair.guard").filter((o) => o.id.startsWith("stair.guard:stairs:"));
    expect(stairs.length).toBeGreaterThan(0);
    for (const o of stairs) expect(o.detail.code).toBe("stair-drop-small");
  });

  it("glazing over a stair is a question, not a proof, whatever its sill: Sentence (7) is not exempted by Sentence (5), and a limiter does not answer it", () => {
    expect(NBC_GUARDS.value.glazingOverStairsMm).toBe(900);
    expect(NBC_GUARDS.evidence).toContain("(7)");
    expect(NBC_GUARDS.evidence).toContain("glazing installed over stairs, ramps and landings that extends to less than 900 mm above the surface of the treads");
    const house = nas();
    const [low, high] = [...house.levels].sort((x, y) => x.elevationMm - y.elevationMm);
    const stairOn = (lv: string) => Object.values(house.elements).filter(isRoom).find((r) => r.roomType === "stair" && r.levelId === lv)!;
    // a window of the given sill in an outside wall at the stair room of a storey, at the spot of the wall nearest to it
    const withWindow = (levelId: string, sill: number, h: HouseModel, id = "w_stair") => {
      const room = Object.values(h.elements).filter(isRoom).find((r) => r.roomType === "stair" && r.levelId === levelId)!;
      let best: { wall: WallElement; offset: number; d: number } | null = null;
      for (const w of Object.values(h.elements).filter(isWall).filter((x) => x.levelId === levelId && x.wallRole === "external")) {
        const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
        for (let o = 0; o + 600 <= len; o += 100) {
          const c = o + 300;
          const p = { x: w.a.x + ((w.b.x - w.a.x) / len) * c, y: w.a.y + ((w.b.y - w.a.y) / len) * c };
          const d = distanceToPolygonBoundary(p, room.polygon);
          if (!best || d < best.d) best = { wall: w, offset: o, d };
        }
      }
      expect(best!.d, "an outside wall runs along the stair room").toBeLessThan(best!.wall.thicknessMm / 2 + 300);
      h.elements[id] = { id, kind: "window", systemId: "architecture", levelId, wallId: best!.wall.id, offsetMm: best!.offset, widthMm: 600, heightMm: 600, sillHeightMm: sill } as WindowElement;
      return id;
    };
    expect(stairOn(low!.id)).toBeDefined();
    // beside the lower flight: the glass is 901 mm above the lower floor, and the stair climbs to the upper one
    for (const sill of [600, 901, 1500]) {
      const h = clone(house);
      const id = withWindow(low!.id, sill, h);
      const o = of(buildLedger(h), "stair.guard").find((x) => x.elementIds[0] === id)!;
      expect(o.state, `sill ${sill}`).toBe("needs-input");
      expect(o.detail.code).toBe("glazing-over-stairs");
      expect(o.missing.map((m) => m.what)).toEqual(["window.glazing-over-stairs"]);
      expect(describeObligation(o).join("\n")).toContain("does not open");
    }
    // at the top landing the glass is more than 900 mm above the treads at 901, and not at 600
    const top = clone(house);
    const hi = withWindow(high!.id, 901, top, "w_top");
    expect(of(buildLedger(top), "stair.guard").find((x) => x.elementIds[0] === hi)!.state).toBe("proven");
    const topLow = clone(house);
    const hl = withWindow(high!.id, 600, topLow, "w_top");
    const q = of(buildLedger(topLow), "stair.guard").find((x) => x.elementIds[0] === hl)!;
    expect(q.state).toBe("needs-input");
    expect(["glazing-over-stairs", "window-needs-guard-or-limiter"]).toContain(q.detail.code);
  });
});

describe("water pressure, NPC 2.6.3.3.", () => {
  it("is a question for every house with fixtures, on a verified record, until the model holds the pressure", () => {
    expect(recordById("npc-2020/2.6.3.3")).toBe(NPC_STATIC_PRESSURE);
    expect(NPC_STATIC_PRESSURE.where).toContain("2-56");
    for (const h of sampleHouses().slice(0, 2)) {
      const l = buildLedger(h.house);
      const o = of(l, "plumbing.supply-pressure");
      expect(o, h.id).toHaveLength(1);
      expect(o[0]!.state).toBe("needs-input");
      expect(o[0]!.missing.map((m) => m.what)).toEqual(["site.water-pressure"]);
      expect(o[0]!.required).toBe(550);
      expect(o[0]!.basis.record).toBe("npc-2020/2.6.3.3");
    }
  });
});

describe("owner questions", () => {
  it("a house carries one named question for each requirement that asks for a person, as long as it has what it is about; each stays open and the house is not ready", () => {
    for (const h of sampleHouses().slice(0, 2)) {
      const l = buildLedger(h.house);
      for (const kind of Object.keys(OWNER_QUESTIONS) as (keyof typeof OWNER_QUESTIONS)[]) {
        const o = of(l, kind);
        if (o.length === 0) continue;
        expect(o, `${h.id} ${kind}`).toHaveLength(1);
        expect(o[0]!.state).toBe("needs-input");
        expect(o[0]!.missing.map((m) => m.what)).toEqual([OWNER_QUESTIONS[kind].what]);
        expect(String(o[0]!.detail.params.who).length).toBeGreaterThan(5);
        expect(actionFor(o[0]!)).toMatchObject({ kind: "owner-question", key: `owner:${kind}` });
      }
      const asked = Object.keys(OWNER_QUESTIONS).filter((k) => of(l, k).length > 0);
      expect(asked.length, h.id).toBeGreaterThanOrEqual(4);
      expect(l.ready).toBe(false);
      expect(l.summary.needsInput).toBeGreaterThanOrEqual(asked.length);
    }
  });

  it("asks nothing about electricity or heating of a house that has none, and still asks about its members and its bylaw", () => {
    const house = nas();
    for (const [id, el] of Object.entries(house.elements)) if (!(isWall(el) || isRoom(el))) delete house.elements[id];
    const l = buildLedger(house);
    expect(of(l, "electrical.service-demand")).toHaveLength(0);
    expect(of(l, "hvac.heating-capacity")).toHaveLength(0);
    expect(of(l, "structure.truss-order")).toHaveLength(0);
    expect(of(l, "structure.member-strength")).toHaveLength(1);
    expect(of(l, "site.bylaw")).toHaveLength(1);
  });

  it("the member questions stay while a beam or a post stands, though every wall is taken away, and go when nothing carries load", () => {
    const house = nas();
    house.elements["beam_x"] = { id: "beam_x", kind: "beam", systemId: "structure", levelId: house.levels[0]!.id, a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, widthMm: 89, depthMm: 235, material: "timber" } as never;
    for (const [id, el] of Object.entries(house.elements)) if (isWall(el)) delete house.elements[id];
    const l = buildLedger(house);
    expect(of(l, "structure.member-strength")).toHaveLength(1);
    expect(of(l, "structure.member-deflection")).toHaveLength(1);
    expect(of(l, "site.bylaw")).toHaveLength(0);
    for (const [id, el] of Object.entries(house.elements)) if (el.kind === "beam" || el.kind === "post") delete house.elements[id];
    const none = buildLedger(house);
    expect(of(none, "structure.member-strength")).toHaveLength(0);
  });

  it("says in words whom the question is for", () => {
    const l = buildLedger(sampleHouses()[0]!.house);
    const o = of(l, "electrical.service-demand")[0]!;
    expect(describeObligation(o).join("\n")).toContain("licensed electrician");
  });
});
