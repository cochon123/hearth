/**
 * Pipes (contract v1.7), read: where a pipe is, which storey it is on, how long and how steep. Pure functions of a document. Everything here is derived from the edge (what each end is) and
 * the geometry attached to it (the path between the ends); nothing is stored twice.
 *
 * A pipe's ends are a port of a fixture (the place is the catalogue's port, turned with the fixture), a stack (its place), another pipe it taps, or open. The path holds the points between
 * the ends; for an end that is another pipe or open, **the path itself holds that end's point** (first or last), because nothing else knows where it is.
 */
import { portOf } from "./catalogue";
import { dist, rotateAbout, type P } from "./geometry";
import type { Doc, Run, RunEnd, StoreyId } from "./schema/shapes";

/** Where a fixture's port is in the plan: the port's place in the fixture's frame, turned by the fixture's rotation. */
export function portPlace(doc: Doc, fixtureId: string, port: string): P {
  const f = doc.fixtures[fixtureId]!;
  const spec = portOf(f.kind, port);
  return rotateAbout({ x: f.at.x + (spec?.at.x ?? 0), y: f.at.y + (spec?.at.y ?? 0) }, f.at, f.rotation);
}

/** The storey a pipe runs on: the one it names, else that of its first end that has one (a fixture's, a stack end's, the pipe it taps). */
export function runStorey(doc: Doc, r: Run, seen: Set<string> = new Set()): StoreyId | undefined {
  if (r.storey) return r.storey;
  // (a pipe that taps a pipe that taps it back has no storey from them: each pipe is looked at once, so that a loop, which the check refuses, cannot be walked for ever)
  if (seen.has(r.id)) return undefined;
  seen.add(r.id);
  for (const end of [r.from, r.to]) {
    if ("fixture" in end) {
      const f = doc.fixtures[end.fixture];
      if (f) return f.storey;
    } else if ("stack" in end) return end.storey;
    else if ("run" in end) {
      const t = doc.runs[end.run];
      const s = t && runStorey(doc, t, seen);
      if (s) return s;
    }
  }
  return undefined;
}

/** Is this end given by the path (another pipe, or open) and not by something that has a place of its own? */
export const endInPath = (end: RunEnd): boolean => "run" in end || "open" in end;

function placeOf(doc: Doc, end: RunEnd): P | undefined {
  if ("fixture" in end) return doc.fixtures[end.fixture] ? portPlace(doc, end.fixture, end.port) : undefined;
  if ("stack" in end) return doc.stacks[end.stack]?.at;
  return undefined;
}

/** The pipe from end to end: the place of each end that has one, and the path between. */
export function runPath(doc: Doc, r: Run): P[] {
  const from = placeOf(doc, r.from);
  const to = placeOf(doc, r.to);
  return [...(from ? [from] : []), ...r.path, ...(to ? [to] : [])];
}

export function runLength(doc: Doc, r: Run): number {
  const pts = runPath(doc, r);
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) total += dist(pts[i]!, pts[i + 1]!);
  return total;
}

/** Fall as a percentage of the pipe's length along the plan. Derived, never stored. */
export function slopePercent(doc: Doc, r: Run): number {
  const length = runLength(doc, r);
  return length === 0 ? 0 : (r.drop / length) * 100;
}

/** The pipes that tap this one, and those that tap them, to the end. */
export function tapsOf(doc: Doc, id: string): string[] {
  const out = new Set<string>();
  for (let more = true; more; ) {
    more = false;
    for (const r of Object.values(doc.runs)) {
      if (out.has(r.id) || r.id === id) continue;
      const on = (e: RunEnd): boolean => "run" in e && (e.run === id || out.has(e.run));
      if (on(r.from) || on(r.to)) {
        out.add(r.id);
        more = true;
      }
    }
  }
  return [...out].sort();
}
