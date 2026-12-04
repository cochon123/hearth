import type { HouseSettings } from "../model/settings";
import type { HouseModel } from "../model/types";
import { approvalFingerprint, structureFingerprint } from "../readiness/fingerprint";

/**
 * The engineer's check and the building approval happen outside Hearth, so
 * only the person can record them. They have one way in: this command,
 * which only the studio's own settings send. The design partner's actions
 * are refused it (`incomingCommandError`), and every other change, a
 * settings patch, a replaced or imported house, keeps them exactly as they
 * were (`keepSignOffs`), so nothing can certify itself.
 */
declare module "./types" {
  interface CommandTypeMap {
    /**
     * Record or clear a sign-off. Hearth stamps what was checked and the
     * date; the person gives the name or reference. `null` clears it.
     */
    "house.recordSignOff": {
      engineering?: { engineer: string } | null;
      approval?: { reference: string } | null;
    };
  }
}

export const SIGN_OFF_COMMAND = "house.recordSignOff";

export const SIGN_OFF_REFUSED =
  "Only the person can record an engineer's check or the building approval, once it has really happened.";

type SignOffKey = "engineering" | "approval";
const SIGN_OFF_KEYS: readonly SignOffKey[] = ["engineering", "approval"];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function withSettings(model: HouseModel, settings: HouseSettings): HouseModel {
  return { ...model, settings };
}

function setKey(settings: HouseSettings, key: SignOffKey, value: HouseSettings[SignOffKey]): HouseSettings {
  const next: HouseSettings = { ...settings };
  if (value === undefined) delete next[key];
  else (next as Record<SignOffKey, unknown>)[key] = value;
  return next;
}

/** `after` with the sign-offs `before` had: what every command but the sign-off one returns. */
export function keepSignOffs(before: HouseModel, after: HouseModel): HouseModel {
  if (after === before) return after;
  let settings = after.settings ?? {};
  let changed = false;
  for (const key of SIGN_OFF_KEYS) {
    if (settings[key] === before.settings?.[key]) continue;
    settings = setKey(settings, key, before.settings?.[key]);
    changed = true;
  }
  return changed ? withSettings(after, settings) : after;
}

/** Applies a sign-off the person recorded, stamped for the house as it stands now. */
export function recordSignOff(
  model: HouseModel,
  payload: { engineering?: { engineer: string } | null; approval?: { reference: string } | null },
): HouseModel {
  let settings: HouseSettings = { ...model.settings };
  let changed = false;
  if (payload.engineering !== undefined) {
    const engineer = payload.engineering?.engineer?.trim();
    // A check with no name is no check: the row asks for one first.
    settings = setKey(
      settings,
      "engineering",
      engineer ? { engineer, confirmedFor: structureFingerprint(model), confirmedOn: today() } : undefined,
    );
    changed = true;
  }
  if (payload.approval !== undefined) {
    const reference = payload.approval?.reference?.trim();
    settings = setKey(
      settings,
      "approval",
      reference ? { reference, approvedFor: approvalFingerprint(model), approvedOn: today() } : undefined,
    );
    changed = true;
  }
  return changed ? withSettings(model, settings) : model;
}
