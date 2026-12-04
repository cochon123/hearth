/** A beam hung shallower than the deepest beam on its post is clear of the post: the check says it does not reach, rather than the house looking more ready than it is. */
import { expect, it } from "vitest";
import { commit } from "@hearth/model";
import { compile } from "@hearth/compiler";
import { structureHouse } from "@hearth/compiler/testing";
import { beamEnd } from "./beam-seats";

function shared(depth: number) {
  const r = commit(structureHouse(), { id: "shared", at: "2026-11-28T10:00:00.000Z", author: { person: "t" }, ops: [
    { op: "beam.add", id: "b_shallow", storey: "s_ground", a: { x: 30000, y: 35000 }, b: { x: 30000, y: 0 }, width: 890, depth, material: "lvl", supports: [{ post: "p_living" }, { wall: "g_ext_0" }] },
  ] } as never);
  if (!r.ok) throw new Error(JSON.stringify(r.reasons));
  return compile(r.history.head);
}

it("a beam 50 mm clear of its post does not bear on it, and says how far short the post stops", () => {
  const b = shared(2500);
  const shallow = b.beams.find((m) => m.beam === "b_shallow")!;
  const end = beamEnd(b, shallow, "a");
  expect(end).toMatchObject({ kind: "no-contact", bearingMm: 0, gapMm: 50 });
  // the end on the wall is unaffected
  expect(beamEnd(b, shallow, "b").kind).toBe("seat");
});

it("beams as deep as each other both bear on the post", () => {
  const b = shared(3000);
  for (const id of ["b_living", "b_shallow"]) {
    const beam = b.beams.find((m) => m.beam === id)!;
    const ends = [beamEnd(b, beam, "a"), beamEnd(b, beam, "b")];
    expect(ends.some((e) => e.kind === "seat" && e.bearingMm > 0), id).toBe(true);
  }
  expect(beamEnd(b, b.beams.find((m) => m.beam === "b_shallow")!, "a").kind).toBe("seat");
});
