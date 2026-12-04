/**
 * What the visit says of a wall: which way its faces look and what it is called come from the wall the person picked (the run of the shape, which runs the way its lowest piece is drawn, and is named for
 * that piece), never from another run or another piece. Two cases of review of #199, on the real houses of the compiler's test set, each of which gave the wrong answer when the face's side was read from
 * the compiler's support runs (which ignore finishes) and the name from the first named piece in the building's order.
 */
import { describe, expect, it } from "vitest";
import { compile } from "@hearth/compiler";
import { realHouses } from "@hearth/compiler/testing";
import { wallRuns } from "@hearth/model";
import { shapeIdsOf } from "@hearth/model/live";
import type { Doc } from "@hearth/model";
import { readVisit } from "./visit";

/** The visit of a document: the building, and the ids the shape gives (found from the document alone). */
function visitOf(doc: Doc) {
  const ids = shapeIdsOf(doc);
  return readVisit({ building: compile(doc), oldIdOf: ids.idOf, oldIdsOf: ids.idsOf, levelOfStorey: ids.levelOfStorey });
}

const left = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
};

describe("a wall in the visit", () => {
  it("looks the way its own piece is drawn, also where a piece drawn opposite to its neighbour has a finish of its own", () => {
    let tested = 0;
    for (const house of realHouses()) {
      const doc = structuredClone(house.doc) as Doc;
      // a piece of a straight wall that is drawn the other way round to its neighbour (the support runs ignore finishes, so they keep it in the wall)
      const support = wallRuns(doc, "support");
      const piece = [...support.runs.values()].flatMap((run) => run.pieces.filter((p) => p.reversed).map((p) => p.id))[0];
      if (!piece) continue;
      const wall = doc.walls[piece]!;
      // the finish of its own makes it a wall of its own to the shape (a person sees it as one), and the sides it is painted on are its own
      doc.walls[piece] = { ...wall, finishes: { left: { material: "tile-ceramic" } } } as typeof wall;
      const shape = wallRuns(doc);
      expect(shape.of.get(piece)!.pieces.map((p) => p.id), `${house.label}: ${piece} is a wall of its own`).toEqual([piece]);
      const visit = visitOf(doc);
      const thing = visit.thingOf(piece);
      const a = doc.nodes[wall.a]!.at, b = doc.nodes[wall.b]!.at;
      const own = left(a, b);
      expect(thing?.wall?.leftNormal, `${house.label}: ${piece}`).toBeDefined();
      expect(thing!.wall!.leftNormal.x, `${house.label}: ${piece} looks the way it is drawn`).toBeCloseTo(own.x, 5);
      expect(thing!.wall!.leftNormal.y, `${house.label}: ${piece} looks the way it is drawn`).toBeCloseTo(own.y, 5);
      tested++;
    }
    expect(tested, "some real house has such a piece").toBeGreaterThan(0);
  });

  it("is called by its own name, where the order of the pieces along the wall is not the order of their ids, and never by another piece's", () => {
    let tested = 0;
    for (const house of realHouses()) {
      const doc = structuredClone(house.doc) as Doc;
      // a wall whose first piece along it is not the piece the wall is named for (the one with the lowest id)
      const run = [...wallRuns(doc).runs.values()].find((r) => r.pieces.length > 1 && r.pieces[0]!.id !== r.id);
      if (!run) continue;
      const other = run.pieces[0]!.id;
      for (const piece of run.pieces) delete doc.names[`walls.${piece.id}`];
      const name = (id: string, text: string) => (doc.names[`walls.${id}`] = { id: `walls.${id}`, of: "walls", target: id, name: text } as never);
      name(other, "Dining room wall");
      // the wall's own piece has no name: the wall has none (it is not called by the name of the other piece)
      expect(visitOf(doc).thingOf(run.id)?.name, `${house.label}: ${run.id} has no name of its own`).toBeNull();
      name(run.id, "Living room wall");
      expect(visitOf(doc).thingOf(run.id)?.name, `${house.label}: ${run.id}`).toBe("Living room wall");
      tested++;
    }
    expect(tested, "some real house has such a wall").toBeGreaterThan(0);
  });
});
