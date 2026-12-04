import type { HouseModel } from "../model/types";
import type { BimFlowSegment, BimFlowTerminal } from "./types";

export interface BimFlowContribution {
  segments: BimFlowSegment[];
  terminals: BimFlowTerminal[];
}

/**
 * Systems publish their MEP geometry for IFC through these compilers. Core
 * never imports systems, so callers pass the compilers they want converted.
 */
export type BimFlowCompiler = (model: HouseModel) => BimFlowContribution;
