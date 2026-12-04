import type { BeamEndFact } from "../building-facts";
import { BASIS } from "../basis";
import type { LedgerContext } from "../context";
import { failed, needsInput, ok, proven, round, type Subject } from "../make";
import type { Owed } from "../owed";
import { NBC_BEAM_BEARING } from "../records";

const RULE = NBC_BEAM_BEARING.value;
/** Below this no note to the span tables allows a beam to bear, mm. */
const LEAST_ANY_NOTE_MM = Math.min(...RULE.tableNotesMm);
/** At or above this a beam meets the largest of the notes, mm. */
const MOST_ANY_NOTE_MM = Math.max(...RULE.tableNotesMm);

/**
 * Bearing of beams that carry a floor, NBC(AE) 9.23.8.1.(1): the length of each end of a beam that rests on what holds it, as the compiler measured it (`BeamSolid.seats`: the contact of the beam's end
 * with the wall or post under it, which is the wall less its openings and the post's own footprint). Steel and laminated-veneer beams are held to 89 mm. A timber beam is held to the notes to the span
 * tables for built-up and glued-laminated beams, which ask 76, 89, 114 or 152 mm by plies, supported length and floors carried; the model holds none of those, so below 76 mm it fails, from 152 mm it
 * passes, and in between it is a question.
 *
 * What the building does not say is a question, never a proof: an end that rests on another beam (it is a connection, not a seat), and a beam that carries only a roof (the Article is "Beams to Support
 * Floors"), and an end drawn to the middle of its support (which is how beams are drawn: half the support is what the drawing shows). An end with nothing under it fails.
 */
export function bearingObligations(ctx: LedgerContext, out: Owed): void {
  const built = ctx.building;
  if (!built) return;
  for (const beam of built.facts.structure.beams) {
    const subject: Subject = { key: beam.id, elementIds: [beam.id], levelId: beam.storey };
    const ends = [
      { name: "start", ...beam.ends.a },
      { name: "end", ...beam.ends.b },
    ];
    const gap = ends.find((e) => e.kind === "no-contact");
    if (gap) {
      out.add(failed("structure.beam-bearing", subject, { basis: BASIS.ruleOfThumb, measured: gap.gapMm!, required: 0, unit: "mm", test: "equals" }, { code: "support-does-not-reach-beam", params: { end: gap.name, gapMm: gap.gapMm! } }, { code: "bring-support-up-to-beam", params: {} }));
      continue;
    }
    // 9.23.8. is "Beams to Support Floors": a beam with no storey above it carries a roof, and no floor provision is applied to it.
    if (beam.carries === "roof") {
      out.add(needsInput("structure.beam-bearing", subject, { basis: BASIS.nbcBeamBearing }, [{ what: "beam.roof-rule", elementIds: [beam.id] }], { code: "roof-beam", params: {} }));
      continue;
    }
    const steelLike = beam.material !== "timber";
    const least = steelLike ? RULE.generalMm : LEAST_ANY_NOTE_MM;
    const required = steelLike ? RULE.generalMm : MOST_ANY_NOTE_MM;
    const base = { basis: BASIS.nbcBeamBearing, unit: "mm" as const, test: "at-least" as const };
    const lengthen = { code: "lengthen-beam-bearing", params: { toMm: required } };

    // An end that rests on nothing fails.
    const loose = ends.find((e) => e.kind === "loose");
    if (loose) {
      out.add(failed("structure.beam-bearing", subject, { ...base, measured: 0, required: least }, { code: "beam-bearing-short", params: { end: loose.name, material: beam.material } }, lengthen));
      continue;
    }
    // An end seated on too little fails, unless the drawing is to the middle of a support that is wide enough, or the seat is cut by an opening.
    const seats = ends.filter((e) => e.kind === "seat");
    const short = seats.filter((e) => e.bearingMm + 0.5 < least);
    const definitelyShort = short.find((e) => !(e.centred && e.bearingMm * 2 + 0.5 >= least) && !e.overOpening);
    if (definitelyShort) {
      out.add(failed("structure.beam-bearing", subject, { ...base, measured: round(definitelyShort.bearingMm, 0), required: least }, { code: "beam-bearing-short", params: { end: definitelyShort.name, material: beam.material } }, lengthen));
      continue;
    }
    // What the drawing cannot show is a question, in the order that matters most to the builder.
    const ask = (code: string, what: string, end: string, measured: number | null) =>
      out.add(needsInput("structure.beam-bearing", subject, { ...base, measured, required }, [{ what, elementIds: [beam.id] }], { code, params: { end } }));
    const worst = seats.length > 0 ? round(Math.min(...seats.map((e) => e.bearingMm)), 0) : null;
    const kinds: [BeamEndFact["kind"], string, string][] = [
      ["over-opening", "beam.end-over-opening", "beam-end-over-opening"],
      ["on-beam", "beam.connection-to-beam", "beam-on-beam"],
      ["beside", "beam.end-rests-on-support", "beam-end-beside-support"],
    ];
    const open = kinds.map(([k, what, code]) => ({ e: ends.find((x) => x.kind === k), what, code })).find((x) => x.e);
    if (open?.e) {
      ask(open.code, open.what, open.e.name, worst);
      continue;
    }
    const cut = seats.find((e) => e.overOpening && e.bearingMm + 0.5 < required);
    if (cut) {
      ask("beam-end-over-opening", "beam.end-over-opening", cut.name, worst);
      continue;
    }
    const centre = short[0];
    if (centre) {
      ask("beam-end-drawn-to-middle", "beam.end-drawn-to-middle", centre.name, round(centre.bearingMm, 0));
      continue;
    }
    const smallest = seats.reduce((a, b) => (b.bearingMm < a.bearingMm ? b : a));
    const measured = round(smallest.bearingMm, 0);
    if (steelLike || measured + 0.5 >= MOST_ANY_NOTE_MM) {
      out.add(proven("structure.beam-bearing", subject, { ...base, measured, required }, ok("beam-bears-enough", { end: smallest.name })));
    } else {
      ask("beam-bearing-depends-on-build", "beam.plies-and-length", smallest.name, measured);
    }
  }
}
