/** The model announces geometric keys. The pipe networks and structure are non-local compiler solves, so those keys also dirty plumbing/building and structure/building. Names alone do not. */
import type { Doc, Patch } from "@hearth/model";
import { invalidated } from "@hearth/model";

export function dirtyKeys(after: Doc, before: Doc, patch: Patch): Set<string> {
  const out = new Set<string>(invalidated(after, before, patch));
  out.delete("adapter/engine");
  // The pipe networks are one solve over every fixture, pipe and stack and the shell round them, so they are made out of date by any of those, by a wall or a floor, or by a space changing what it is open to (a rename does not). The model announces no
  // key of a fixture, a pipe or a stack: they are read from the patch.
  if ([...out].some((k) => /^(solid|join|faces|floor|stairwell)\//.test(k)) || patch.some((c) => c.c === "fixtures" || c.c === "runs" || c.c === "stacks" || (c.c === "spaces" && (c.after as { intent?: string } | null)?.intent !== (c.before as { intent?: string } | null)?.intent))) out.add("plumbing/building");
  if ([...out].some((k) => /^(solid|join|faces|floor|roof|stairwell|beam|post)\//.test(k))) out.add("structure/building");
  // Likewise the electrical analyses: the fittings, the cables and the circuits, the walls and spaces they hang on, and what a space is for (a rename is not).
  const usedFor = (c: { after: unknown; before: unknown }) => {
    const x = c.after as { use?: string; intent?: string } | null, y = c.before as { use?: string; intent?: string } | null;
    return x?.use !== y?.use || x?.intent !== y?.intent;
  };
  if ([...out].some((k) => /^(solid|join|faces|floor|stairwell)\//.test(k)) || patch.some((c) => c.c === "fittings" || c.c === "lines" || c.c === "circuits" || (c.c === "spaces" && usedFor(c)))) out.add("electrical/building");
  if (out.has("electrical/building") || [...out].some(k => k.startsWith("floor/"))) out.add("placements/building");
  // The heating analyses and the walk of the runs: the fittings and runs, the zones, the walls and spaces they sit in, the structure, and the house record (its envelope and climate).
  if ([...out].some((k) => /^(solid|join|faces|floor|roof|stairwell|beam|post)\//.test(k)) || out.has("electrical/building") || patch.some((c) => c.c === "fittings" || c.c === "lines" || c.c === "zones" || c.c === "runs" || c.c === "house" || (c.c === "spaces" && usedFor(c)))) { out.add("hvac/building"); out.add("routes/building"); }
  // The finishes analysis: what people chose for any surface, the walls and spaces they cover (and what a space is for: a wet room is judged), and the showers beside them. A rename or a wall's other fields are not among them.
  const finishesOf = (v: unknown): string => JSON.stringify((v as { finishes?: unknown } | null)?.finishes ?? null);
  const finishesMoved = (c: { before: unknown; after: unknown }) => finishesOf(c.before) !== finishesOf(c.after);
  // The roofs' shape (a covering follows it) and the furniture a kitchen's splash zone is measured from (a base cabinet, a range) are among them too.
  if ([...out].some((k) => /^(solid|join|faces|floor|roof|stairwell)\//.test(k)) || patch.some((c) => c.c === "fixtures" || c.c === "house" || c.c === "furnishings" || ((c.c === "walls" || c.c === "openings" || c.c === "roofs") && finishesMoved(c)) || (c.c === "spaces" && (finishesMoved(c) || usedFor(c))))) out.add("finishes/building");
  if (out.has("structure/building") || patch.some(c => c.c === "house")) out.add("members/building");
  return out;
}
