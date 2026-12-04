import { BASIS } from "../basis";
import type { LedgerContext } from "../context";
import { houseFacts, type HouseFacts } from "../facts";
import type { ObligationKind } from "../kinds";
import { needsInput, type Subject } from "../make";
import type { Owed } from "../owed";

/**
 * Owner questions: a requirement of the Canadian codes that asks for a design by a person (an electrician, an engineer, a truss maker, a heating designer)
 * or for a document that cannot be read here. The house carries one named question for each, as long as the house has the thing it is about. The question
 * stays open, and blocks readiness, until it is answered; nothing here ever passes by itself.
 */
export interface OwnerQuestion {
  /** The `missing.what` of the obligation: `owner:` and the kind. */
  what: string;
  /** Who can answer it. */
  who: string;
  /** The clause that makes it a requirement, or why there is none. */
  clause: string;
  /** Does this house have what the question is about? */
  holds: (facts: HouseFacts) => boolean;
}

const electrical = (f: HouseFacts) => f.counts.electrical > 0;
const heating = (f: HouseFacts) => f.counts.hvac > 0;
const built = (f: HouseFacts) => f.counts.walls > 0;
/** Something that carries load: a wall, a beam or a post. Taking the walls away does not take away a beam. */
const carries = (f: HouseFacts) => f.counts.walls > 0 || f.counts.members > 0;

export const OWNER_QUESTIONS = {
  "structure.member-strength": { what: "owner:structure.member-strength", who: "a structural engineer, or the span tables for the species and grade bought", clause: "NBC(AE) 9.23.4.2.(1) to (3), 4.3.1.1.(1)", holds: carries },
  "structure.member-deflection": { what: "owner:structure.member-deflection", who: "a structural engineer, or the span tables for the species and grade bought", clause: "NBC(AE) 4.1.3.5.(1), 9.23.4.2.(2)", holds: carries },
  "structure.truss-order": { what: "owner:structure.truss-order", who: "the roof truss supplier's design drawings", clause: "NBC(AE) 9.23.14.11.(1) to (3)", holds: (f) => f.counts.roofs > 0 },
  "site.bylaw": { what: "owner:site.bylaw", who: "the owner or the permit authority, against the town's land use bylaw", clause: "no clause of the NBC or the NPC: the town's bylaw", holds: built },
  "electrical.service-demand": { what: "owner:electrical.service-demand", who: "a licensed electrician", clause: "Canadian Electrical Code, Section 8 (not readable here)", holds: electrical },
  "electrical.voltage-drop": { what: "owner:electrical.voltage-drop", who: "a licensed electrician", clause: "Canadian Electrical Code, Section 8 (not readable here)", holds: electrical },
  "hvac.heating-capacity": { what: "owner:hvac.heating-capacity", who: "the heating designer or installer, by CSA F280", clause: "NBC(AE) 9.33.5.1.(1)", holds: heating },
  "hvac.duct-friction": { what: "owner:hvac.duct-friction", who: "the heating designer or installer", clause: "NBC(AE) 9.33.4.1.(1)", holds: heating },
} as const satisfies Partial<Record<ObligationKind, OwnerQuestion>>;

export type OwnerKind = keyof typeof OWNER_QUESTIONS;

export function professionalObligations(ctx: LedgerContext, out: Owed): void {
  const facts = houseFacts(ctx.model);
  const house: Subject = { key: "house", elementIds: [] };
  for (const [kind, q] of Object.entries(OWNER_QUESTIONS) as [OwnerKind, OwnerQuestion][]) {
    if (!q.holds(facts)) continue;
    out.add(needsInput(kind, house, { basis: BASIS.unknown }, [{ what: q.what, elementIds: [] }], { code: "owner-question", params: { who: q.who, clause: q.clause } }));
  }
}
