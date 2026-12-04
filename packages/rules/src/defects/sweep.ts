import type { Command } from "@hearth/engine/src/core/commands/types";
import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { isWall } from "@hearth/engine/src/core/model/guards";
import { carryingWallIds } from "../context";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { runAllValidation } from "@hearth/engine/src/core/registry";
import { isIssueBlocking } from "@hearth/engine/src/core/validation/code";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { buildLedger } from "../ledger";
import type { Ledger } from "../types";
import { judge } from "./run";
import { supportedBy } from "./supports";
import type { DefectInstance } from "./types";

/**
 * Every wall that carries load, one at a time: knock it out. A weak model has done that to real houses and today's checks said nothing, so this asks, wall by wall, whether anything noticed. A wall
 * carries load because of what rests on it (the compiled building's bearing), not because somebody marked it.
 */
export interface SweepRow {
  houseId: string;
  action: "removed";
  walls: number;
  /** The ledger failed or opened an obligation of an expected kind on what rests on the wall. */
  ledgerNoticed: number;
  /** The ledger got worse somewhere, but not where a structural change is expected to show. */
  ledgerOnlyElsewhere: number;
  /** Nothing in the ledger got worse. */
  ledgerSilent: number;
  /** Today's checks raised a new finding of any kind. */
  checksNoticed: number;
  /** Today's checks raised a new blocking finding. */
  checksBlocked: number;
  /** Walls the ledger was silent on, by id. */
  silentWalls: string[];
  /** Walls nothing the engine measures rests on: no beam end, span, roof or wall above comes out different without them. */
  holdingNothing: number;
}

const KINDS = ["structure.floor-span", "structure.load-path", "structure.roof-span", "structure.beam-support", "structure.beam-span", "structure.beam-size", "structure.stair-opening-support", "structure.roof-edge-support", "house.element-kept"] as const;

export function sweepBearingWalls(houseId: string, house: HouseModel, before: Ledger = buildLedger(house), only?: readonly string[]): SweepRow[] {
  const carrying = carryingWallIds(house);
  const walls = Object.values(house.elements).filter(isWall).filter((w) => carrying.has(w.id) && (!only || only.includes(w.id)));
  const knownIssues = new Set(runAllValidation(house, ANALYSIS_SYSTEMS).map((x) => x.id));
  const rows: SweepRow[] = [];
  for (const action of ["removed"] as const) {
    const row: SweepRow = { houseId, action, walls: walls.length, ledgerNoticed: 0, ledgerOnlyElsewhere: 0, ledgerSilent: 0, checksNoticed: 0, checksBlocked: 0, silentWalls: [], holdingNothing: 0 };
    for (const wall of walls) {
      const commands: Command[] = [{ type: "element.remove", payload: { id: wall.id } }];
      // The defect is tied to what the wall explicitly holds up, by the engine's own measurement. Nothing on the same storey that merely sits nearby counts.
      const holds = supportedBy(house, commands, wall.id);
      if (holds.length === 0) row.holdingNothing += 1;
      const instance: DefectInstance = {
        what: wall.id,
        commands,
        expect: { kinds: KINDS, elementIds: holds },
      };
      const broken = applyCommandsToClone(house, instance.commands);
      const after = buildLedger(broken);
      const { caughtBy, worsenedAnywhere } = judge(before, after, instance);
      if (caughtBy.length > 0) {
        row.ledgerNoticed += 1;
      }
      else if (worsenedAnywhere > 0) row.ledgerOnlyElsewhere += 1;
      else {
        row.ledgerSilent += 1;
        row.silentWalls.push(wall.id);
      }
      const afterIssues = runAllValidation(broken, ANALYSIS_SYSTEMS);
      const fresh = afterIssues.filter((x) => !knownIssues.has(x.id));
      if (fresh.length > 0) row.checksNoticed += 1;
      if (fresh.some(isIssueBlocking)) row.checksBlocked += 1;
    }
    rows.push(row);
  }
  return rows;
}
