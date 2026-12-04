import { describe, expect, it } from "vitest";
import { countedLabel, layoutRoomLabel, pluralize, wrapRoomName } from "./text";

describe("pluralize", () => {
  it("keeps the singular at count 1", () => {
    expect(pluralize(1, "Lavatory")).toBe("Lavatory");
    expect(pluralize(1, "Toilet")).toBe("Toilet");
  });

  it("uses -ies for consonant-y nouns", () => {
    expect(pluralize(2, "Lavatory")).toBe("Lavatories");
    expect(pluralize(5, "lavatory")).toBe("lavatories");
  });

  it("pluralizes the last word of a label", () => {
    expect(pluralize(2, "Kitchen sink")).toBe("Kitchen sinks");
    expect(pluralize(2, "Water heater")).toBe("Water heaters");
    expect(pluralize(2, "Hose bib")).toBe("Hose bibs");
  });
});

describe("countedLabel", () => {
  it("prefixes the count", () => {
    expect(countedLabel(1, "Lavatory")).toBe("1 Lavatory");
    expect(countedLabel(2, "Lavatory")).toBe("2 Lavatories");
  });
});

describe("wrapRoomName / layoutRoomLabel", () => {
  it("wraps POWDER ROOM onto two lines when the budget is tight", () => {
    expect(wrapRoomName("Powder room", 8)).toEqual(["POWDER", "ROOM"]);
    expect(wrapRoomName("Living", 12)).toEqual(["LIVING"]);
  });

  it("never breaks a single word in half", () => {
    expect(wrapRoomName("Ensuite", 4)).toEqual(["ENSUITE"]);
    const narrow = layoutRoomLabel({ name: "Laundry", widthPx: 40, heightPx: 40 });
    expect(narrow.hidden).toBe(false);
    expect(narrow.lines).toEqual(["LAUNDRY"]);
    expect(narrow.fontPx).toBeLessThan(9);
  });

  it("hides labels when the room is under ~24 px on screen", () => {
    const hidden = layoutRoomLabel({ name: "Powder room", widthPx: 20, heightPx: 20 });
    expect(hidden.hidden).toBe(true);
  });

  it("drops the area line when height is tight and keeps the name", () => {
    const tight = layoutRoomLabel({ name: "Powder room", widthPx: 90, heightPx: 28 });
    expect(tight.hidden).toBe(false);
    expect(tight.lines.length).toBeGreaterThanOrEqual(1);
    expect(tight.fontPx).toBeGreaterThanOrEqual(9);
    expect(tight.fontPx).toBeLessThanOrEqual(14);
    expect(tight.showArea).toBe(false);
  });

  it("shows area when the inscribed box is tall enough", () => {
    const roomy = layoutRoomLabel({ name: "Living", widthPx: 160, heightPx: 80 });
    expect(roomy.hidden).toBe(false);
    expect(roomy.showArea).toBe(true);
    expect(roomy.lines).toEqual(["LIVING"]);
  });
});
