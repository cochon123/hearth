/**
 * Finishes and furniture (contract v1.5), read: the inputs of their products, which the invalidation map is held to. Pure functions of a document.
 *
 *   fixture/<id>     a plumbing fixture's product: its kind, place, turn, the floor of its storey, and the space it stands in (found from the faces, so a room cut or joined, or a wall moved, changes it)
 *   furniture/<id>   a piece's solid: its kind, place, turn, size and elevation, on the floor of its storey
 *   finishes/<storey>  every finish of a storey as the compiler paints it: what each surface of each space, wall, opening, roof and object is finished in, and (since a wall's faces
 *                    and a room's walls are found from the walls) the walls and spaces they sit on
 */
import { facesFor, inFace } from "./faces";
import { digestText } from "./hash";
import { portPlace, runStorey } from "./pipes";
import type { Doc, RunEnd } from "./schema/shapes";

export function furnishInputs(doc: Doc): Map<string, string> {
  const out = new Map<string, string>();
  const floor = (storey: string): number | null => {
    const s = doc.storeys[storey];
    return s ? (doc.datums[s.floor]?.elevation ?? null) : null;
  };
  for (const f of Object.values(doc.fixtures)) {
    // the space it stands in, by the face its place is in: nothing stored, found each time
    const face = facesFor(doc, f.storey).faces.find((x) => inFace(x, f.at));
    const space = face ? Object.values(doc.spaces).filter((s) => (s.storey === f.storey && inFace(face, s.anchor)) || (s.span === f.storey && s.spanAnchor && inFace(face, s.spanAnchor))).map((s) => s.id).sort() : [];
    out.set(`fixture/${f.id}`, JSON.stringify({ kind: f.kind, at: f.at, rotation: f.rotation, floor: floor(f.storey), space, traits: f.traits ?? null }));
  }
  // a pipe: what it joins, where each end is (a port's place comes from its fixture, a stack's from the stack, a tapped pipe's from that pipe), the path, the fall, the size, the height and the floor it is measured from
  // (a pipe that taps another carries that pipe's digest, not its whole text: a tapped pipe is read once however many pipes tap it, and a pipe that taps and is tapped is not written out twice)
  const done = new Map<string, string>();
  const runInput = (id: string, seen: ReadonlySet<string>): { text: string; loopy: boolean } => {
    const r = doc.runs[id];
    if (!r) return { text: JSON.stringify({ run: id, gone: true }), loopy: false };
    if (seen.has(id)) return { text: JSON.stringify({ run: id, loop: true }), loopy: true };
    const known = done.get(id);
    if (known !== undefined) return { text: known, loopy: false };
    const next = new Set(seen).add(id);
    let loopy = false;
    const end = (e: RunEnd): unknown => {
      if ("fixture" in e) return { fixture: e.fixture, port: e.port, at: doc.fixtures[e.fixture] ? portPlace(doc, e.fixture, e.port) : null };
      if ("stack" in e) return { stack: e.stack, storey: e.storey, at: doc.stacks[e.stack]?.at ?? null };
      if ("run" in e) {
        const t = runInput(e.run, next);
        loopy ||= t.loopy;
        return { tap: digestText(t.text) };
      }
      return { open: true };
    };
    const st = runStorey(doc, r);
    const text = JSON.stringify({ system: r.system, from: end(r.from), to: end(r.to), path: r.path, drop: r.drop, diameter: r.diameter, material: r.material, elevation: r.elevation ?? null, storey: st ?? null, floor: st ? floor(st) : null });
    // (what was worked out inside a loop depends on where the walk began, so it is not kept)
    if (!loopy) done.set(id, text);
    return { text, loopy };
  };
  for (const r of Object.values(doc.runs)) out.set(`run/${r.id}`, runInput(r.id, new Set()).text);
  for (const f of Object.values(doc.furnishings)) {
    out.set(`furniture/${f.id}`, JSON.stringify({ kind: f.kind, at: f.at, rotation: f.rotation, width: f.width, depth: f.depth, height: f.height, elevation: f.elevation, floor: floor(f.storey) }));
  }
  const storeys = new Map<string, unknown[]>();
  const add = (storey: string | undefined, item: unknown): void => {
    if (storey === undefined) return;
    const list = storeys.get(storey);
    if (list) list.push(item);
    else storeys.set(storey, [item]);
  };
  for (const s of Object.values(doc.spaces)) add(s.storey, { space: s.id, anchor: s.anchor, intent: s.intent, finishes: s.finishes ?? null });
  for (const w of Object.values(doc.walls)) {
    const a = doc.nodes[w.a]?.at;
    const b = doc.nodes[w.b]?.at;
    add(w.storey, { wall: w.id, a, b, half: (doc.wallTypes[w.type]?.thickness ?? 0) / 2, role: w.role.kind, finishes: w.finishes ?? null });
  }
  for (const o of Object.values(doc.openings)) add(doc.walls[o.wall]?.storey, { opening: o.id, wall: o.wall, from: o.from, to: o.to, finishes: o.finishes ?? null });
  // (a roof, a fixture or a piece of furniture with no finish gives the painter nothing to paint)
  for (const r of Object.values(doc.roofs)) if (r.finishes) add(r.storey, { roof: r.id, finishes: r.finishes });
  for (const x of Object.values(doc.fixtures)) if (x.finishes) add(x.storey, { fixture: x.id, finishes: x.finishes });
  for (const f of Object.values(doc.furnishings)) if (f.finishes) add(f.storey, { furnishing: f.id, finishes: f.finishes });
  for (const [storey, items] of storeys) out.set(`finishes/${storey}`, JSON.stringify(items.sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1))));
  return out;
}
