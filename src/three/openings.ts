import { OPENING } from "@hearth/look";
import type { DoorElement } from "@/core/model/elements";

export const DOOR_FRAME_MM = OPENING.doorFrameMm;
const DOOR_LEAF_THICK_MM = OPENING.leafThickMm;
const DOOR_OPEN_RAD: number = OPENING.leafOpenRad; // ~70°

/** Left swing opens toward the wall's CCW normal (local +Z after quatAlong). */
export function doorSwingYaw(swing: DoorElement["swing"], openRad = DOOR_OPEN_RAD): number {
  return swing === "left" ? -openRad : openRad;
}

interface DoorLeafLayout {
  /** Hinge X in metres, relative to the opening centre (wall A→B is +X). */
  hingeX: number;
  /** Leaf centre X from the hinge, along the closed leaf. */
  leafCenterX: number;
  /** Yaw around the hinge. Sliding doors stay 0 and shift in X. */
  yaw: number;
  /** Extra X shift of the hinge group (sliding). */
  slideX: number;
  leafWidthMm: number;
  leafHeightMm: number;
  leafThickMm: number;
}

export function doorLeaves(
  door: Pick<DoorElement, "widthMm" | "heightMm" | "swing" | "doorType">,
  frameMm = DOOR_FRAME_MM,
): DoorLeafLayout[] {
  if (door.doorType === "opening") return [];
  const leafHeightMm = Math.max(400, door.heightMm - frameMm * OPENING.leafShortOfFrame);
  const thick = DOOR_LEAF_THICK_MM;
  if (door.doorType === "sliding") {
    const leafWidthMm = door.widthMm * OPENING.slidingLeafShare;
    return [
      {
        hingeX: 0,
        leafCenterX: 0,
        yaw: 0,
        slideX: leafWidthMm * OPENING.slidingShift * 0.001,
        leafWidthMm,
        leafHeightMm,
        leafThickMm: thick,
      },
    ];
  }
  if (door.doorType === "double") {
    const leafWidthMm = door.widthMm * OPENING.doubleLeafShare;
    const half = (door.widthMm / 2) * 0.001;
    return [
      {
        hingeX: -half,
        leafCenterX: (leafWidthMm / 2) * 0.001,
        yaw: doorSwingYaw("left"),
        slideX: 0,
        leafWidthMm,
        leafHeightMm,
        leafThickMm: thick,
      },
      {
        hingeX: half,
        leafCenterX: (-leafWidthMm / 2) * 0.001,
        yaw: doorSwingYaw("right"),
        slideX: 0,
        leafWidthMm,
        leafHeightMm,
        leafThickMm: thick,
      },
    ];
  }
  const leafWidthMm = door.widthMm - frameMm * OPENING.singleShortOfFrame;
  return [
    {
      hingeX: (-door.widthMm / 2) * 0.001,
      leafCenterX: (leafWidthMm / 2) * 0.001,
      yaw: doorSwingYaw(door.swing),
      slideX: 0,
      leafWidthMm,
      leafHeightMm,
      leafThickMm: thick,
    },
  ];
}
