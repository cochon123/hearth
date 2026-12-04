import type { LedgerContext } from "../context";
import type { Owed } from "../owed";
import { bearingObligations } from "./bearing";
import { clearanceObligations } from "./clearance";
import { electricalObligations } from "./electrical";
import { guardObligations } from "./guards";
import { hvacObligations } from "./hvac";
import { plumbingObligations } from "./plumbing";
import { professionalObligations } from "./professional";
import { lostObligations } from "./left-out";
import { houseObligations, roomObligations } from "./rooms";
import { structureObligations } from "./structure";

export type Generator = (ctx: LedgerContext, out: Owed) => void;

/** The generators that already say the building's ids; every other one reads the shape, and its ids are moved over as it writes (`Owed.fromShape`). */
export const ON_BUILDING: ReadonlySet<Generator> = new Set<Generator>([roomObligations, lostObligations, structureObligations, bearingObligations, plumbingObligations, electricalObligations]);

/** Every place obligations come from. Each one reads the house and writes what it owes. */
export const GENERATORS: readonly Generator[] = [
  structureObligations,
  bearingObligations,
  roomObligations,
  lostObligations,
  houseObligations,
  plumbingObligations,
  electricalObligations,
  hvacObligations,
  clearanceObligations,
  guardObligations,
  professionalObligations,
];
