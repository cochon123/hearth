/**
 * Small houses for the hard fixtures: one storey, one room whose walls can be cut, joined, lowered or tilted.
 */
import { commit, createHistory, type History } from "../history";
import { emptyDoc } from "../document";
import type { Operation, TransactionInput } from "../schema/operations";
import type { Point } from "../schema/shapes";
import { P, mm, tx } from "./house";

export function must(h: History, input: TransactionInput): History {
  const r = commit(h, input);
  if (!r.ok) throw new Error(`rejected ${input.id}: ${JSON.stringify(r.reasons)}`);
  return r.history;
}

export const setup: Operation[] = [
  { op: "datum.add", id: "d0" as never, name: "Floor", elevation: mm(0) },
  { op: "datum.add", id: "d1" as never, name: "Plate", elevation: mm(2700) },
  { op: "storey.add", id: "s0" as never, name: "Ground", floor: "d0" as never, top: "d1" as never },
  { op: "wallType.add", id: "wt" as never, name: "Wall", thickness: mm(100) },
];

/** A closed outline of walls through the given corners, named c0, c1, ... and w0, w1, ... */
export function outline(corners: readonly Point[], prefix = "c"): Operation[] {
  return corners.map((at, i) => ({
    op: "wall.add" as const,
    id: `${prefix}w${i}` as never,
    storey: "s0" as never,
    a: i === 0 ? { at, as: `${prefix}0` as never } : { node: `${prefix}${i}` as never },
    b: i === corners.length - 1 ? { node: `${prefix}0` as never } : { at: corners[i + 1]!, as: `${prefix}${i + 1}` as never },
    type: "wt" as never,
  }));
}

/** A rectangular room, `w` by `d` millimetres, with a space named Studio. */
export function studio(w = 4000, d = 3000): History {
  let h = createHistory(emptyDoc("Lab"));
  h = must(h, tx("l1", setup, "Datums"));
  h = must(h, tx("l2", outline([P(0, 0), P(w, 0), P(w, d), P(0, d)]), "Walls"));
  const space = Object.values(h.head.spaces)[0]!;
  return must(h, tx("l3", [{ op: "space.set", id: space.id, name: "Studio", use: "living", intent: "covered" }], "Name"));
}
