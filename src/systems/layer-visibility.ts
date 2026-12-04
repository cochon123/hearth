import type { Profile } from "@/shell/layout";

/**
 * Plan layer opacities. Active system is full; services you are not working
 * on stay visible but step back, so rooms and furniture read first.
 */
const LAYER_OPACITY = {
  active: 1,
  architectureContext: 0.9,
  inactiveService: 0.4,
} as const;

type PlanLayerRole = "active" | "context" | "ghost";

/**
 * Systems with nothing to hide: the build sheet is its own view, and finishes
 * only draw while they are the system being worked on. Neither gets a
 * show/hide switch, and an old "hidden" setting for them is ignored.
 */
export const ALWAYS_SHOWN_SYSTEM_IDS: readonly string[] = ["build-sheet", "finishes"];

export function isPlanLayerVisible(opts: {
  systemId: string;
  hiddenSystemIds: readonly string[];
}): boolean {
  if (opts.systemId === "build-sheet") return false;
  if (ALWAYS_SHOWN_SYSTEM_IDS.includes(opts.systemId)) return true;
  return !opts.hiddenSystemIds.includes(opts.systemId);
}

/** True when every switchable layer is off, so the plan and 3D draw nothing. */
export function everyLayerHidden(systemIds: readonly string[], hiddenSystemIds: readonly string[]): boolean {
  const switchable = systemIds.filter((id) => !ALWAYS_SHOWN_SYSTEM_IDS.includes(id));
  return switchable.length > 0 && switchable.every((id) => hiddenSystemIds.includes(id));
}

/** Layers that describe the house itself rather than a trade running through it. */
const CONTEXT_SYSTEM_IDS: readonly string[] = ["architecture", "furnishings"];

/** A trade running through the house: pipes, wires, ducts, framing. */
export function isServiceLayer(systemId: string): boolean {
  return !CONTEXT_SYSTEM_IDS.includes(systemId) && !ALWAYS_SHOWN_SYSTEM_IDS.includes(systemId);
}

/**
 * Layers the plan and 3D leave out. Chosen: exactly the layers switched off.
 * Following the turn (no layer switches; the architecture read first): every
 * trade stays out unless the trade is the one being worked on, picked, or
 * pointed at.
 */
export function hiddenLayerIds(opts: {
  systemIds: readonly string[];
  layers: Profile["layers"];
  hiddenSystemIds: readonly string[];
  concernedSystemIds: readonly string[];
}): readonly string[] {
  if (opts.layers === "chosen") return opts.hiddenSystemIds;
  return opts.systemIds.filter((id) => isServiceLayer(id) && !opts.concernedSystemIds.includes(id));
}

export function planLayerRole(systemId: string, activeSystemId: string): PlanLayerRole {
  if (systemId === activeSystemId) return "active";
  if (CONTEXT_SYSTEM_IDS.includes(systemId)) return "context";
  return "ghost";
}

/**
 * Opacity only. CSS `filter` on a transforming SVG group forces the browser to
 * re-rasterize the whole subtree every pan/zoom frame.
 */
export function planLayerPaint(role: PlanLayerRole): { opacity: number; filter: string } {
  if (role === "active") return { opacity: LAYER_OPACITY.active, filter: "none" };
  if (role === "context") {
    return { opacity: LAYER_OPACITY.architectureContext, filter: "none" };
  }
  return {
    opacity: LAYER_OPACITY.inactiveService,
    filter: "none",
  };
}

/** Ghost services under architecture context, active system on top. */
export function planLayerPaintOrder(systemId: string, activeSystemId: string): number {
  const role = planLayerRole(systemId, activeSystemId);
  if (role === "ghost") return 1;
  if (role === "context") return 2;
  return 3;
}
