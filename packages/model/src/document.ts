/**
 * The document as plain data, canonical serialization, and the patch: what a transaction changed, entity by entity.
 * A patch is the unit the history stores. Applying it, or its inverse, is how undo and replay work.
 */
import { COLLECTIONS, NAMED, type CollectionName, type Doc, type EntityOf } from "./schema/shapes";

export function emptyDoc(name: string): Doc {
  return {
    name,
    datums: {},
    storeys: {},
    wallTypes: {},
    nodes: {},
    walls: {},
    openings: {},
    spaces: {},
    retired: {},
    lineage: {},
    stairs: {},
    roofs: {},
    fixtures: {},
    stacks: {},
    runs: {},
    posts: {},
    beams: {},
    furnishings: {},
    fittings: {},
    lines: {},
    circuits: {},
    zones: {},
    house: {},
    names: {},
  };
}

/**
 * Collections added to the document after the format was frozen (v1.4: posts and beams; v1.5: furnishings; v1.6: fittings, lines, circuits, zones and the house record). While one is empty it is left out of the canonical text, so that every digest taken before
 * it existed (the genesis of an old file, its snapshots, its head) still holds for the same house read by a build that has it. Once something is in it, it is in the text.
 */
export const ADDITIVE_COLLECTIONS: readonly string[] = ["posts", "beams", "furnishings", "fittings", "lines", "circuits", "zones", "house", "names"];

const emptyAdditive = (k: string, v: unknown): boolean => ADDITIVE_COLLECTIONS.includes(k) && !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0;

/** JSON with every object's keys in sorted order: two equal documents give one string. */
export function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).filter((k) => !emptyAdditive(k, o[k])).sort().map((k) => [k, sortKeys(o[k])]));
  }
  return v;
}

export const sameValue = (a: unknown, b: unknown): boolean => a === b || canonical(a) === canonical(b);

export type Change = {
  c: CollectionName;
  id: string;
  before: unknown | null;
  after: unknown | null;
};
export type Patch = Change[];

export const invert = (patch: Patch): Patch =>
  patch.map((ch) => ({ c: ch.c, id: ch.id, before: ch.after, after: ch.before })).reverse();

/** The entities a patch touches, as `collection/id`. */
export const touched = (patch: Patch): Set<string> => new Set(patch.map((ch) => `${ch.c}/${ch.id}`));

export type PatchConflict = { c: CollectionName; id: string; expected: unknown | null; found: unknown | null };

/**
 * Apply a patch. Every change states what it expects to find; if the document holds something else the patch does not
 * apply, and nothing changes. This is what makes "undo never rewinds past a later edit" checkable.
 */
/** The patch that takes one document to another: every entity that differs, by collection and id, as the history stores a change. */
export function patchBetween(from: Doc, to: Doc): Patch {
  const out: Patch = [];
  for (const c of COLLECTIONS) {
    const a = (from[c] ?? {}) as Record<string, unknown>;
    const b = (to[c] ?? {}) as Record<string, unknown>;
    for (const id of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const before = a[id] ?? null;
      const after = b[id] ?? null;
      // Documents share what an edit left alone, so most entities are the very same object on both sides.
      if (before === after) continue;
      if (canonical(before) !== canonical(after)) out.push({ c, id, before, after });
    }
  }
  return out;
}

export function applyPatch(doc: Doc, patch: Patch): { ok: true; doc: Doc } | { ok: false; conflicts: PatchConflict[] } {
  const conflicts: PatchConflict[] = [];
  const next: Record<string, Record<string, unknown>> = {};
  for (const ch of patch) {
    const base = (next[ch.c] ??= { ...(doc[ch.c] as Record<string, unknown>) });
    const found = base[ch.id] ?? null;
    if (!sameValue(found, ch.before)) {
      conflicts.push({ c: ch.c, id: ch.id, expected: ch.before, found });
      continue;
    }
    if (ch.after === null) delete base[ch.id];
    else base[ch.id] = ch.after;
  }
  if (conflicts.length > 0) return { ok: false, conflicts };
  return { ok: true, doc: { ...doc, ...next } as Doc };
}

/**
 * A working copy that records what changed. Reads see the writes; `patch()` is the net change, one entry per entity,
 * with the value first seen as `before` and the last written as `after`. An entity written back to what it was is no change.
 */
export class Draft {
  private working: Doc;
  private first = new Map<string, unknown | null>();
  private copied = new Set<CollectionName>();
  private order: string[] = [];

  constructor(readonly base: Doc) {
    this.working = { ...base };
  }

  get doc(): Doc {
    return this.working;
  }

  get<C extends CollectionName>(c: C, id: string): EntityOf<C> | undefined {
    return (this.working[c] as Record<string, EntityOf<C>>)[id];
  }

  all<C extends CollectionName>(c: C): EntityOf<C>[] {
    return Object.values(this.working[c] as Record<string, EntityOf<C>>);
  }

  private own(c: CollectionName): Record<string, unknown> {
    if (!this.copied.has(c)) {
      (this.working as Record<string, unknown>)[c] = { ...(this.working[c] as Record<string, unknown>) };
      this.copied.add(c);
    }
    return this.working[c] as Record<string, unknown>;
  }

  private note(c: CollectionName, id: string): void {
    const key = `${c}/${id}`;
    if (!this.first.has(key)) {
      this.first.set(key, ((this.base[c] as Record<string, unknown>)[id] ?? null) as unknown | null);
      this.order.push(key);
    }
  }

  set<C extends CollectionName>(c: C, entity: EntityOf<C> & { id: string }): void {
    this.note(c, entity.id);
    this.own(c)[entity.id] = entity;
  }

  delete(c: CollectionName, id: string): void {
    this.note(c, id);
    delete this.own(c)[id];
    // A name goes with the thing it names (v1.10), so that none outlives it, and a thing made later under the same id does not inherit it.
    if ((NAMED as readonly string[]).includes(c)) {
      const key = `${c}.${id}`;
      if (this.working.names?.[key] !== undefined) {
        this.note("names", key);
        delete this.own("names")[key];
      }
    }
  }

  patch(): Patch {
    const out: Patch = [];
    for (const key of this.order) {
      const slash = key.indexOf("/");
      const c = key.slice(0, slash) as CollectionName;
      const id = key.slice(slash + 1);
      const before = this.first.get(key) ?? null;
      const after = ((this.working[c] as Record<string, unknown>)[id] ?? null) as unknown | null;
      if (!sameValue(before, after)) out.push({ c, id, before, after });
    }
    return out;
  }
}

export function sortedIds(doc: Doc, c: CollectionName): string[] {
  return Object.keys(doc[c] as Record<string, unknown>).sort();
}

export { COLLECTIONS };
