/**
 * Whether a room of the old house stands under the sky. The old house says so by a tag, or by calling the room a patio, a courtyard or a terrace; that reading of a NAME belongs to the old house's
 * adapters (`serviceSpace`, the load facts), here. The algorithms on plain facts read the tag alone: a building's rooms carry what they are for and whether they are open to the sky
 * (`intent`), never a name, so renaming a room cannot change what the walk or the load makes of it.
 */
export const OPEN_TO_SKY_TAG = "envelope:open-to-sky";

export function isOpenAirRoomElement(room: { name?: string; tags?: readonly string[] }): boolean {
  return Boolean(room.tags?.includes(OPEN_TO_SKY_TAG)) || /\b(patio|courtyard|terrace)\b/i.test(room.name ?? "");
}

/** The tags of an old room, with the open-sky tag its name implies made explicit. */
export function tagsOfRoomElement(room: { name?: string; tags?: readonly string[] }): string[] {
  const tags = [...(room.tags ?? [])];
  return isOpenAirRoomElement(room) && !tags.includes(OPEN_TO_SKY_TAG) ? [...tags, OPEN_TO_SKY_TAG] : tags;
}
