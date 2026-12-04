import { describe, expect, it, vi } from "vitest";
import { createSceneHover } from "./selectable";

describe("createSceneHover", () => {
  it("wakes only the element hover leaves and the one it enters", () => {
    const hover = createSceneHover("wall-a");
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    const all = vi.fn();
    hover.watch("wall-a", a);
    hover.watch("wall-b", b);
    hover.watch("wall-c", c);
    hover.watchAll(all);

    hover.set("wall-b");

    expect(hover.current()).toBe("wall-b");
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).not.toHaveBeenCalled();
    expect(all).toHaveBeenCalledTimes(1);
  });

  it("ignores repeats of the current hover", () => {
    const hover = createSceneHover();
    const listener = vi.fn();
    hover.watch("door", listener);
    hover.watchAll(listener);

    hover.set(null);

    expect(listener).not.toHaveBeenCalled();
  });

  it("keeps a re-subscribed element awake after an earlier listener leaves", () => {
    const hover = createSceneHover();
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = hover.watch("room", first);
    stopFirst();
    hover.watch("room", second);
    // A stale unsubscribe must not drop the newer listener set.
    stopFirst();

    hover.set("room");

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
