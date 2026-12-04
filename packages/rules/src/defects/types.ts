import type { Command } from "@hearth/engine/src/core/commands/types";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { ObligationKind } from "../kinds";
import type { Ledger } from "../types";

/** Where a ledger is expected to notice a defect: the same element and the same kind, or the same storey for a defect with no single subject. */
export interface Expectation {
  kinds: readonly ObligationKind[];
  /** An obligation counts when it is about one of these elements (or this room). */
  elementIds?: readonly string[];
  /** For a defect with no single element: any obligation of those kinds on these storeys. */
  levelIds?: readonly string[];
  /** An obligation counts when a finding attached to it names (in its own list of elements) one of these: the element the defect added. */
  findingMentions?: readonly string[];
}

export interface DefectInstance {
  /** What the defect is, for the report, naming what was broken. */
  what: string;
  commands: readonly Command[];
  expect: Expectation;
}

export interface Defect {
  id: string;
  area: "structure" | "plumbing" | "electrical" | "heating" | "rooms" | "stairs" | "clearance" | "shell";
  /** One line: the way the house is broken. */
  text: string;
  /** Picks what to break in this house, or says there is nothing of the kind to break. `before` is the house's own ledger. */
  plan(house: HouseModel, before: Ledger): DefectInstance | null;
}
