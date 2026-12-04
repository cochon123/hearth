import type { Doc } from "@hearth/model";
import type { Label } from "./types";

/** The names of the spaces of one storey: what each is called and for, and where its name goes. */
export function labelsOf(doc: Doc, storey: string): Label[] {
  return Object.values(doc.spaces)
    .filter((s) => s.storey === storey)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((s) => ({ id: `label/${s.id}`, key: `labels/${storey}`, source: [`spaces/${s.id}`], space: s.id, storey, name: s.name, use: s.use, intent: s.intent, floorFinish: s.floorFinish, ...(s.dressing ? { dressing: s.dressing } : {}), anchor: s.anchor }));
}
