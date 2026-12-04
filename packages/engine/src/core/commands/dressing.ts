import { changeDressingExclusions, type DressingChoice } from "../model/dressing";
import { isRoom } from "../model/guards";
import type { HouseModel } from "../model/types";

declare module "./types" {
  interface CommandTypeMap {
    /**
     * Leave one thing out of the automatic dressing of a room (`roomId`), or of the front entrance (`null`), or put it back. The choice is added to
     * or taken off the list the house holds at the moment the command runs, so a command replayed on a house that has changed since (the person
     * left something else out meanwhile) adds to what is there and does not replace it.
     */
    "dressing.change": { roomId: string | null; choice: DressingChoice; hide: boolean };
  }
}

const empty = (value: object) => Object.keys(value).length === 0;

export function changeDressing(model: HouseModel, payload: { roomId: string | null; choice: DressingChoice; hide: boolean }): HouseModel {
  const { roomId, choice, hide } = payload;
  if (roomId === null) {
    const next = changeDressingExclusions(model.settings?.entranceDressing, choice, hide);
    if (JSON.stringify(next) === JSON.stringify(model.settings?.entranceDressing ?? {})) return model;
    const { entranceDressing: _was, ...rest } = model.settings ?? {};
    return { ...model, settings: empty(next) ? rest : { ...rest, entranceDressing: next }, updatedAt: new Date().toISOString() };
  }
  const room = model.elements[roomId];
  if (!room || !isRoom(room)) return model;
  const next = changeDressingExclusions(room.dressing, choice, hide);
  if (JSON.stringify(next) === JSON.stringify(room.dressing ?? {})) return model;
  const { dressing: _was, ...rest } = room;
  const changed = empty(next) ? rest : { ...rest, dressing: next };
  return { ...model, elements: { ...model.elements, [roomId]: changed }, updatedAt: new Date().toISOString() };
}
