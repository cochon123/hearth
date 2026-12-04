import { describe, expect, it } from "vitest";
import { reduceCore } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import { isRoom } from "@/core/model/guards";
import { createSampleHouse } from "@/core/samples/two-storey";

const change = (roomId: string | null, choice: Extract<Command, { type: "dressing.change" }>["payload"]["choice"], hide = true): Command => ({ type: "dressing.change", payload: { roomId, choice, hide } });
const house = createSampleHouse("2026-01-01T00:00:00.000Z");
const room = Object.values(house.elements).find(isRoom)!;
const dressingOf = (model: typeof house) => {
  const found = model.elements[room.id];
  return found && isRoom(found) ? found.dressing : undefined;
};

describe("dressing.change", () => {
  it("adds one choice to the list the house holds when it runs, so two of them add up", () => {
    const first = reduceCore(house, change(room.id, { piece: '["rug","rug"]' }));
    const both = reduceCore(first, change(room.id, { piece: '["plant","floor-plant",1200,3400]' }));
    expect(dressingOf(both)?.pieces).toEqual(['["plant","floor-plant",1200,3400]', '["rug","rug"]']);
    // the same command run on a house that has changed since adds to it
    const other = reduceCore(house, change(room.id, { kind: "lamp" }));
    expect(dressingOf(reduceCore(other, change(room.id, { piece: '["rug","rug"]' })))).toEqual({ kinds: ["lamp"], pieces: ['["rug","rug"]'] });
  });

  it("does nothing, and says so by returning the same house, where the choice is already in place", () => {
    const left = reduceCore(house, change(room.id, { all: true }));
    expect(reduceCore(left, change(room.id, { all: true }))).toBe(left);
    expect(reduceCore(house, change(room.id, { kind: "lamp" }, false))).toBe(house);
    expect(reduceCore(house, change("no_such_room", { all: true }))).toBe(house);
  });

  it("puts a piece back whichever of its places it was left out from, and leaves no empty list behind", () => {
    const left = reduceCore(house, change(room.id, { piece: '["picture","picture",4000,0]' }));
    const back = reduceCore(left, change(room.id, { piece: '["picture","picture",4060,20]' }, false));
    expect(dressingOf(back)).toBeUndefined();
    expect("dressing" in (back.elements[room.id] as object)).toBe(false);
  });

  it("works on the front entrance the same way, and leaves the rest of the settings as they were", () => {
    const first = reduceCore(house, change(null, { piece: '["lamp","lantern"]' }));
    const second = reduceCore(first, change(null, { kind: "plant" }));
    expect(second.settings?.entranceDressing).toEqual({ kinds: ["plant"], pieces: ['["lamp","lantern"]'] });
    expect(second.settings?.location).toEqual(house.settings?.location);
    const empty = reduceCore(reduceCore(second, change(null, { kind: "plant" }, false)), change(null, { piece: '["lamp","lantern"]' }, false));
    expect(empty.settings && "entranceDressing" in empty.settings).toBe(false);
  });
});
