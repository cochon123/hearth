/**
 * What the ledger measures on a building, against the building it is measured on and the findings the checks make of it: the ledger and the checks read one walk, one set of rooms and one set of runs.
 */
import { describe, expect, it } from "vitest";
import { compile } from "@hearth/compiler";
import { SLICE_HOUSES, loadDoc, grid } from "@hearth/compiler/testing";
import { circulationOf, validateCirculation } from "./architecture";
import { CheckContext } from "./context";
import { ledgerFactsOf } from "./ledger-facts";

const houses = [...SLICE_HOUSES.map((name) => ({ name, doc: loadDoc(name) })), { name: "grid 2", doc: grid(2, false).head }, { name: "grid 3", doc: grid(3, true).head }];

describe("the facts the ledger measures on a building", () => {
  it("are made once for each building", () => {
    const building = compile(houses[0]!.doc);
    expect(ledgerFactsOf(building)).toBe(ledgerFactsOf(building));
  });

  for (const { name, doc } of houses) {
    describe(name, () => {
      const building = compile(doc);
      const facts = ledgerFactsOf(building);

      it("has a room for each space the walls enclose, on a storey the building has", () => {
        expect(facts.rooms.size).toBe(building.rooms.filter((r) => r.part === "own").length);
        for (const room of facts.rooms.values()) {
          expect(facts.storeys.some((s) => s.id === room.storey), room.id).toBe(true);
          expect(room.areaMm2, room.id).toBeGreaterThan(0);
          expect(room.clearWidthMm, room.id).toBeGreaterThan(0);
        }
      });

      it("says who can walk where as the circulation check does: a room is reached exactly when the check does not say there is no way in", () => {
        const told = new Set(validateCirculation(new CheckContext(building)).filter((i) => i.code === "arch.circulation.unreachable").map((i) => i.roomId));
        // (a room nobody is expected to walk to, a court the entry door opens on, may be reached all the same: it is only judged that matters)
        for (const room of facts.rooms.values()) if (room.judged) expect(room.reached, room.id).toBe(!told.has(room.id));
        // and the walk is the check's own: the doors each room has are the doors the walk found
        const walk = circulationOf(new CheckContext(building));
        for (const room of facts.rooms.values()) expect(room.doors, room.id).toBe([...walk.doorRooms.values()].filter((near) => near.some((r) => r.id === room.id)).length);
      });

      it("has every opening on a run of walls it lies inside, and every wall piece in one run", () => {
        const pieces = new Map<string, string>();
        for (const run of facts.walls.values()) {
          for (const piece of run.pieces) {
            expect(pieces.has(piece), `${piece} is in two runs`).toBe(false);
            pieces.set(piece, run.id);
          }
        }
        expect([...pieces.keys()].sort()).toEqual(building.walls.map((w) => w.wall).sort());
        const cut = building.walls.reduce((n, w) => n + w.openings.length, 0);
        expect(facts.openings.size).toBe(cut);
        for (const opening of facts.openings.values()) {
          const run = facts.walls.get(opening.wall);
          expect(run, opening.id).toBeDefined();
          expect(opening.marginMm, opening.id).toBeGreaterThanOrEqual(-0.5);
          expect(opening.widthMm + 2 * Math.max(opening.marginMm, 0), opening.id).toBeLessThanOrEqual(run!.lengthMm + 0.5);
        }
        // a run's openings add up to what its walls hold
        for (const run of facts.walls.values()) expect(run.openings).toBe([...facts.openings.values()].filter((o) => o.wall === run.id).length);
      });

      it("has a ceiling a room can be held to: the clear height is the storey's less the finishes, and a room the table does not govern asks nothing", () => {
        for (const room of facts.rooms.values()) {
          const storey = facts.storeys.find((s) => s.id === room.storey)!;
          expect(room.ceilingClearMm, room.id).toBeGreaterThan(0);
          expect(room.ceilingClearMm, room.id).toBeLessThanOrEqual(building.storeys.find((s) => s.id === storey.id)!.top / 10 - storey.elevationMm);
          if (["garage", "closet", "pantry", "stair", "elevator"].includes(room.roomType) && !room.sleeping) expect(room.ceilingRequiredMm, room.id).toBeNull();
        }
      });

      it("has the structure the building says: one way down for each load path, a footing for each strip and pad, a span for each space and roof, and a header for each opening of a wall that carries", () => {
        const st = facts.structure;
        const product = building.structure;
        expect(st.loadPaths.length).toBe(product.loadPaths.length);
        for (const m of st.loadPaths) {
          const entry = product.loadPaths.find((l) => l.kind === m.kind && (m.kind === "post" ? l.element === m.element : facts.walls.get(m.element)?.pieces.includes(l.element)))!;
          expect(entry, m.element).toBeDefined();
          expect([m.supported, m.nothingBelow]).toEqual([entry.supported, entry.nothingBelow]);
        }
        // a footing for each strip and pad the compiler laid, no other
        const members = building.physicalStructure.members.filter((x) => x.kind === "strip-footing" || x.kind === "pad-footing");
        expect(st.footings.length).toBe(members.length);
        // a floor is spanned by the space its walls enclose, a roof by itself or its region
        expect(st.spans.length).toBe(product.spans.length);
        for (const sp of st.spans) {
          if (sp.kind === "floor") expect(building.rooms.some((r) => r.space === sp.region && r.part === "own"), sp.region).toBe(true);
          expect(sp.spanMm, sp.region).toBeGreaterThanOrEqual(0);
        }
        // the walls that carry are the building's bearing walls, by run; and each opening of one has an entry
        for (const id of st.carrying) expect(facts.walls.has(id), id).toBe(true);
        const bearing = new Set(building.bearing);
        const inCarrying = building.walls.filter((w) => bearing.has(w.wall)).flatMap((w) => w.openings.map((o) => o.id));
        expect(st.openings.map((o) => o.opening).sort()).toEqual([...inCarrying].sort());
        // a beam's ends rest on what the compiler measured: a seat is never longer than the longest contact the compiler's solid has there, and an end that touches nothing is not a seat
        for (const beam of st.beams) {
          const solid = building.beams.find((b) => b.beam === beam.id)!;
          for (const [name, end] of [["a", beam.ends.a], ["b", beam.ends.b]] as const) {
            const contact = solid.seats.filter((x) => x.end === name && !x.support.startsWith("beam:")).reduce((m, x) => Math.max(m, x.length / 10), 0);
            expect(end.bearingMm, `${beam.id} ${name}`).toBeLessThanOrEqual(contact + 0.05);
            if (end.kind === "seat") expect(end.bearingMm, `${beam.id} ${name}`).toBeGreaterThan(0);
            else expect(end.bearingMm, `${beam.id} ${name}`).toBe(0);
          }
        }
      });

      it("names a floor opening by the stair room it starts in, with the room above beside it", () => {
        // (a void, a double-height space, is a hole in the floor over it too, and is named by its space)
        for (const o of facts.structure.stairOpenings) {
          expect(building.rooms.some((r) => r.space === o.id), o.id).toBe(true);
          expect(building.rooms.some((r) => r.space === o.upper), o.upper).toBe(true);
        }
      });

      it("has the stair the building planned in each stair room, and none in any other", () => {
        for (const room of facts.rooms.values()) {
          if (room.roomType !== "stair") expect(room.stair, room.id).toBeNull();
          else if (room.stair) {
            expect(room.stair.riserMm, room.id).toBeGreaterThan(0);
            expect(room.stair.goingMm, room.id).toBeGreaterThan(0);
          }
        }
      });
    });
  }

  it("has a fitting for each placement of the building, with the room it serves", () => {
    for (const { doc } of houses) {
      const building = compile(doc);
      const facts = ledgerFactsOf(building);
      expect(facts.fittings.size).toBe(building.placement.placements.length);
      for (const p of building.placement.placements) {
        const fact = facts.fittings.get(p.fitting)!;
        expect([fact.room, fact.wall, fact.support, fact.supported]).toEqual([p.room, p.wall, p.support, p.supported]);
        expect(fact.outside).toBe(p.wall !== null && building.outside.includes(p.wall));
      }
    }
  });
});
