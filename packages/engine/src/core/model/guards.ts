import type {
  BeamElement,
  DoorElement,
  HouseElement,
  PostElement,
  RoofElement,
  RoomElement,
  WallElement,
  WindowElement,
} from "./elements";

export function isWall(el: HouseElement): el is WallElement {
  return el.kind === "wall";
}

export function isDoor(el: HouseElement): el is DoorElement {
  return el.kind === "door";
}

export function isWindow(el: HouseElement): el is WindowElement {
  return el.kind === "window";
}

export function isRoom(el: HouseElement): el is RoomElement {
  return el.kind === "room";
}

export function isRoof(el: HouseElement): el is RoofElement {
  return el.kind === "roof";
}

export function isBeam(el: HouseElement): el is BeamElement {
  return el.kind === "beam";
}

export function isPost(el: HouseElement): el is PostElement {
  return el.kind === "post";
}

export function isHostedOpening(el: HouseElement): el is DoorElement | WindowElement {
  return el.kind === "door" || el.kind === "window";
}
