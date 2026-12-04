/**
 * What is wrong with how the cables, ducts and pipes of a resolved building run through its walls, floors and ceilings: out of the house, across a stair opening, inside an outside wall, over an
 * unheated room. The walk is the compiler's product (`building.routes`, one for the three trades); this says what each stretch it found means. Ids are the building's.
 */
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { FRAMING_DEPTH_MM, listPlaces, placeName, type RouteFlagKind } from "@hearth/engine/services";
import type { RunFact, RunFlag } from "@hearth/compiler";
import { formatModelLength, formatModelSize, type CheckContext } from "./context";

const CODE_SUFFIX: Record<RouteFlagKind, string> = {
  outside: "route.outside",
  opening: "route.opening",
  freeze: "freeze",
  "duct-envelope": "envelope",
  "duct-unheated": "unheated",
  bulkhead: "bulkhead",
};

/** The code stem and the plain name of a run of each trade. */
const SUBJECT = {
  electrical: { prefix: "electrical.wire", fallback: "Cable run", of: "lines", reroute: "electrical.rerouteWire" },
  hvac: { prefix: "hvac.duct", fallback: "Duct", of: "lines", reroute: "hvac.rerouteDuct" },
  plumbing: { prefix: "plumbing.run", fallback: "Pipe run", of: "runs", reroute: "plumbing.rerouteRun" },
} as const;

function describe(c: CheckContext, run: RunFact, name: string, flag: RunFlag): { title: string; message: string; suggestion: string } {
  const metres = (mm: number) => formatModelLength(c, mm, 1);
  const size = (mm: number) => formatModelSize(c, mm);
  const quoted = `“${name}”`;
  const nameOf = {
    wall: (id: string) => c.name("walls", id),
    room: (id: string) => c.rooms.find((r) => r.id === id)?.name,
    member: (id: string) => c.name("beams", id) ?? c.name("posts", id),
  };
  const where = listPlaces(flag.places.map((p) => placeName(p, nameOf)));
  const length = flag.length / 10;
  switch (flag.kind) {
    case "outside":
      return { title: "This run leaves the house", message: `${quoted} runs ${metres(length)} outside the walls (${where}). Nothing can carry or protect it there.`, suggestion: "Reroute it inside the house, or move what it serves indoors." };
    case "opening":
      return { title: "This run crosses a floor opening", message: `${quoted} crosses the open ${where} for ${metres(length)}. There is no framing there to hang it from.`, suggestion: "Reroute it around the opening." };
    case "freeze":
      return { title: "This water line can freeze", message: `${quoted} runs ${metres(length)} through ${where}, outside the heated part of the house. Water standing there freezes and bursts the pipe.`, suggestion: "Keep water lines in interior walls and heated floors." };
    case "duct-envelope":
      return { title: "This duct runs inside the outside wall", message: `${quoted} runs ${metres(length)} inside ${where}. A duct does not fit in that wall and would lose its air's heat outside.`, suggestion: "Reroute it through the ceilings of heated rooms." };
    case "duct-unheated":
      return { title: "This duct passes through an unheated space", message: `${quoted} runs ${metres(length)} through ${where}. A duct there must be sealed metal with no openings, insulated, and still loses heat.`, suggestion: "Reroute it through heated rooms, or plan a sealed, insulated duct there." };
    case "bulkhead":
      return { title: "This duct needs a dropped ceiling", message: `${quoted} is ${size(run.depth / 10)} deep, more than the ${size(FRAMING_DEPTH_MM)} floor framing, and runs ${metres(length)} over ${where}. The ceiling there would have to come down to hide it.`, suggestion: "Run it over a hall or closet, or plan a boxed-down ceiling where it passes." };
  }
}

/** The findings of one trade's runs, with the reroute offered for each that laying the run out again clears (the product says which). */
export function routeIssues(c: CheckContext, system: keyof typeof SUBJECT): Issue[] {
  const subject = SUBJECT[system];
  const out: Issue[] = [];
  for (const run of c.building.routes.runs) {
    if (system === "plumbing" ? run.kind !== "pipe" : run.system !== system) continue;
    const name = c.name(subject.of, run.run) ?? subject.fallback;
    for (const flag of run.flags) {
      const code = `${subject.prefix}.${CODE_SUFFIX[flag.kind]}`;
      const text = describe(c, run, name, flag);
      // the reroute is offered for the findings the better path clears, and it carries that very path
      const fix = run.clears.includes(flag.kind) && run.relaid ? { fix: { type: subject.reroute, payload: { id: run.run, points: run.relaid.map((q) => ({ x: q.x / 10, y: q.y / 10 })) } } as never, fixLabel: "Reroute it" } : {};
      out.push({ id: `${code}.${run.run}`, systemId: system, severity: flag.severity, code, ...text, elementIds: [run.run], levelId: run.storey, ...fix });
    }
  }
  return out;
}
