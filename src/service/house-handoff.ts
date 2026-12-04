import type { Entry } from "@hearth/model";
import type { HouseModel } from "@/core/model/types";

export const BROWSER_UPDATE_BLOCKED = "Close other Hearth tabs to finish updating.";
export const HOUSE_MOVING = "This house is moving to Hearth on this computer.";
export const HOUSE_MOVED = "This house now lives in Hearth on this computer. You can look at this saved version or make an editable copy.";

export type MoveReceipt = { key: string; id: string; tip: string };
export type HouseMove =
  | { state: "moving"; key: string; until: number }
  | { state: "moved"; receipt: MoveReceipt; published: boolean; destination?: string };

export type IncomingHouse = {
  receipt: MoveReceipt;
  /** The daemon already has a house with a related history, or the move will create a new one. */
  change:
    | { type: "existing"; base: string; entries: Entry[] }
    | { type: "new"; text: string; copy: HouseModel };
};

export type PreparedHouse = { receipt: MoveReceipt; source: string };

export interface MoveInbox {
  read(key: string): Promise<PreparedHouse | null>;
  keep(move: PreparedHouse): Promise<void>;
  forget(key: string): Promise<void>;
}

/** A retired browser house is readable but cannot be written under its old identity. */
export class HouseMoveBlocked extends Error {
  constructor(readonly move: HouseMove) {
    super(move.state === "moving" ? HOUSE_MOVING : HOUSE_MOVED);
  }
}

export function activeMove(move: HouseMove | undefined): HouseMove | undefined {
  return move?.state === "moving" && move.until <= Date.now() ? undefined : move;
}
