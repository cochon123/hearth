import type { Obligation } from "./types";

/**
 * An obligation plus the element ids today's findings use to point at it.
 * A finding finds its obligation by one of these anchors; the first element is the default.
 */
export interface OwedEntry {
  obligation: Obligation;
  anchors: string[];
}

/**
 * An obligation said in other ids: every element, storey and room it names, and its own id where that is made of the element's. A generator that still reads the house shape writes shape ids; the
 * ledger names things by the building's (`BuildingOfHouse.forward`), so what such a generator writes is moved over here, once, as it is added.
 */
export function inIds(o: Obligation, to: (id: string) => string): Obligation {
  const elementIds = o.elementIds.map(to);
  const moved = (id: string | null) => (id === null ? null : to(id));
  let id = o.id;
  const at = o.elementIds.findIndex((e) => o.id === `${o.kind}:el:${e}`);
  if (at >= 0) id = `${o.kind}:el:${elementIds[at]}`;
  else {
    // a debt keyed by a group (a wall-line is `storey:side:first wall`) ends in the element it is named for: that one is said in the new id too
    const last = o.elementIds.findIndex((e, i) => to(e) !== e && o.id.endsWith(`:${e}`) && !o.elementIds.slice(0, i).some((p) => o.id.endsWith(`:${p}`) && p.length > e.length));
    if (last >= 0) id = `${o.id.slice(0, o.id.length - o.elementIds[last]!.length)}${elementIds[last]}`;
  }
  const levelId = moved(o.levelId);
  const roomId = moved(o.roomId);
  const missing = o.missing.map((m) => ({ ...m, elementIds: m.elementIds.map(to) }));
  const unchanged = id === o.id && levelId === o.levelId && roomId === o.roomId && elementIds.every((e, i) => e === o.elementIds[i]) && missing.every((m, i) => m.elementIds.every((e, j) => e === o.missing[i]!.elementIds[j]));
  return unchanged ? o : { ...o, id, elementIds, levelId, roomId, missing };
}

const STATE_RANK: Readonly<Record<Obligation["state"], number>> = { proven: 0, "needs-input": 1, failed: 2 };

/** What generators write into. Ids are unique: two obligations with one id is a bug in a generator. */
export class Owed {
  readonly entries: OwedEntry[] = [];
  private readonly ids = new Set<string>();
  /** Where the generator now writing says shape ids: they are moved to the building's as they come in. Null for a generator that already says the building's. */
  fromShape: ((id: string) => string) | null = null;
  /** Where the generator now writing may say one id twice, because two things of the drawing are one of the building's (the pieces of one wall run): the worse of the two stands. */
  merging = false;

  add(written: Obligation, anchors: readonly string[] = written.elementIds.slice(0, 1)): void {
    const to = this.fromShape;
    const obligation = to ? inIds(written, to) : written;
    const moved = to ? anchors.map(to) : [...anchors];
    if (this.ids.has(obligation.id)) {
      // Two walls of the drawing that are one wall of the building (a run of pieces end to end, named once) owe the same debt in one id: the run owes it, and it is met only when both are. One that
      // says it is not met stands for the pair. Any other generator saying one id twice is a bug.
      const at = to || this.merging ? this.entries.findIndex((e) => e.obligation.id === obligation.id) : -1;
      if (at < 0) throw new Error(`Two obligations share the id "${obligation.id}"`);
      const held = this.entries[at]!;
      const worse = STATE_RANK[obligation.state] > STATE_RANK[held.obligation.state] ? obligation : held.obligation;
      this.entries[at] = { obligation: worse, anchors: [...new Set([...held.anchors, ...moved])] };
      return;
    }
    this.ids.add(obligation.id);
    this.entries.push({ obligation, anchors: moved });
  }
}
