import { controlledLights } from "@/systems/electrical/relationships";
import type { HouseModel } from "@/core/model/types";
import type { ExploreHit, ExploreLight } from "../contracts";

/** Lights switch on and off by hand; doors open by walking through them. */
export interface ExploreAction { kind: "light"; ids: string[]; label: string }
export const INTERACTION_REACH_M = 3;

/** Visit-only state: trying the house never edits its design or its history. */
export class ExploreInteractions {
  readonly doors = new Map<string, boolean>();
  readonly lights = new Map<string, boolean>();
  /** Bumped when a light is switched. A door swinging open leaves each room's light as it was. */
  revision = 0;

  lightStrength(id: string | undefined, automatic: number): number {
    const override = id ? this.lights.get(id) : undefined;
    return override === undefined ? automatic : override ? 1 : 0;
  }

  action(model: HouseModel, lights: readonly ExploreLight[], hit: ExploreHit | null, automatic: number): ExploreAction | null {
    if (!hit || hit.distanceM > INTERACTION_REACH_M) return null;
    const el = model.elements[hit.elementId];
    if (!el) return null;
    const controllable = lights.filter(light => light.elementId && model.elements[light.elementId]?.kind !== "window");
    const own = controllable.filter(light => light.elementId === el.id);
    let ids = own.map(light => light.elementId!);
    const isSwitch = el.kind === "electrical.device" && ["switch", "three-way-switch", "dimmer"].includes(el.deviceType);
    if (isSwitch) {
      ids = controlledLights(model, el).map(light => light.id)
        .filter(id => controllable.some(light => light.elementId === id));
    }
    ids = [...new Set(ids)];
    if (!ids.length) return null;
    const on = ids.some(id => this.lightStrength(id, automatic) > 0);
    return { kind: "light", ids, label: `Turn ${on ? "off" : "on"}${isSwitch ? " lights" : ""}` };
  }

  /** Walking into a shut door swings it open, as a hand on the handle would. */
  openDoor(id: string): void {
    this.doors.set(id, true);
  }

  activate(action: ExploreAction, automatic: number): void {
    const on = action.ids.some(id => this.lightStrength(id, automatic) > 0);
    for (const id of action.ids) this.lights.set(id, !on);
    this.revision += 1;
  }
}
