import { describe, expect, it } from "vitest";
import { pictureTitle } from "./picture-name";

describe("pictureTitle", () => {
  it("drops a picture file's ending and nothing else", () => {
    expect(pictureTitle("Recreation room from the hall end.png")).toBe("Recreation room from the hall end");
    expect(pictureTitle("kitchen.JPEG")).toBe("kitchen");
    expect(pictureTitle("Plan v2")).toBe("Plan v2");
    expect(pictureTitle("notes.txt")).toBe("notes.txt");
    expect(pictureTitle(".png")).toBe(".png");
  });
});
