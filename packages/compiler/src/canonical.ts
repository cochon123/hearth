import { digest } from "@hearth/model";
import type { AnyProduct, ResolvedBuilding } from "./types";

/** JSON with every object's keys in sorted order: two equal buildings give one string. */
export function canonicalText(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/**
 * Whether two values give the same `canonicalText`, without writing either out: what an incremental compile asks of every product it might keep. Same rules as the text: keys in any order, a key
 * whose value is `undefined` (or a function) is not there, `undefined` in a list reads as `null`, a number that is not finite reads as `null`.
 */
export function sameCanonical(a: unknown, b: unknown): boolean {
  // Alone, `undefined` writes nothing at all, which is not the text of `null`.
  if ((a === undefined) !== (b === undefined)) return false;
  return sameJson(a, b);
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const ta = jsonKind(a);
  const tb = jsonKind(b);
  if (ta !== tb) return false;
  if (ta === "null") return true;
  if (ta === "array") {
    const x = a as unknown[];
    const y = b as unknown[];
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!sameJson(x[i], y[i])) return false;
    return true;
  }
  if (ta === "object") {
    const x = a as Record<string, unknown>;
    const y = b as Record<string, unknown>;
    let count = 0;
    for (const k of Object.keys(x)) {
      if (absent(x[k])) continue;
      count++;
      if (!Object.prototype.hasOwnProperty.call(y, k) || absent(y[k]) || !sameJson(x[k], y[k])) return false;
    }
    for (const k of Object.keys(y)) if (!absent(y[k])) count--;
    return count === 0;
  }
  return a === b;
}

const absent = (v: unknown): boolean => v === undefined || typeof v === "function" || typeof v === "symbol";

/** What a value is as JSON writes it, where that differs from `typeof`. */
function jsonKind(v: unknown): string {
  if (v === null || v === undefined || typeof v === "function" || typeof v === "symbol") return "null";
  if (typeof v === "number") return Number.isFinite(v) ? "number" : "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])]));
  }
  return v;
}

/** A checksum of the whole building. Throws if a number in it is not an integer: the building holds integers only. */
export const buildingDigest = (b: ResolvedBuilding): string => digest(b);

/**
 * Every keyed product of a building, by id. The plumbing fixtures are in the building (`fixtures`) but are not keyed products: the model announces no key of a fixture's own, so no key can be
 * held to what a fixture changes, and a reader that keeps its own copy of them compares by value.
 */
export function productsOf(b: ResolvedBuilding): Map<string, AnyProduct> {
  const out = new Map<string, AnyProduct>();
  for (const list of [b.walls, b.joins, b.rooms, b.labels, b.floors, b.roofs, b.crowns, b.posts, b.beams, b.furniture, b.stairs, [b.plumbing], [b.structure], [b.physicalStructure], [b.electrical], [b.placement], [b.hvac], [b.routes], [b.finishes]] as AnyProduct[][]) for (const p of list) out.set(p.id, p);
  return out;
}

/**
 * The invalidation key each product is rebuilt under, with a digest of everything built under it: what changed between two buildings is the keys whose
 * digest differs or that are in only one. (`faces/<storey>` also covers the join caps' corners; see the note on what the model's keys leave out.)
 */
export function digestsByKey(b: ResolvedBuilding): Map<string, string> {
  const groups = new Map<string, AnyProduct[]>();
  for (const p of productsOf(b).values()) groups.set(p.key, [...(groups.get(p.key) ?? []), p]);
  const out = new Map<string, string>();
  for (const [k, list] of groups) out.set(k, digest(list.sort((a, b) => (a.id < b.id ? -1 : 1))));
  return out;
}

export function changedKeys(before: ResolvedBuilding, after: ResolvedBuilding): Set<string> {
  const a = digestsByKey(before);
  const b = digestsByKey(after);
  const out = new Set<string>();
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) out.add(k);
  return out;
}
