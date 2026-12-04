import { describe, expect, it } from "vitest";
import { createWheelGestureReader } from "./wheel-gesture";

const event = (over: Partial<{ deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; timeStamp: number }>) => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  timeStamp: 0,
  ...over,
});

describe("createWheelGestureReader", () => {
  it("reads a mouse notch as a wheel", () => {
    const read = createWheelGestureReader();
    expect(read(event({ deltaY: 120, timeStamp: 0 }))).toBe("wheel");
    expect(read(event({ deltaY: 100, timeStamp: 1000 }))).toBe("wheel");
    expect(read(event({ deltaY: 3, deltaMode: 1, timeStamp: 2000 }))).toBe("wheel");
  });

  it("reads small or sideways pixel deltas as a trackpad swipe", () => {
    const read = createWheelGestureReader();
    expect(read(event({ deltaY: 6, timeStamp: 0 }))).toBe("swipe");
    expect(read(event({ deltaX: 40, deltaY: 0, timeStamp: 1000 }))).toBe("swipe");
  });

  it("keeps a fast swipe a swipe even when one event is large", () => {
    const read = createWheelGestureReader();
    expect(read(event({ deltaY: 8, timeStamp: 0 }))).toBe("swipe");
    expect(read(event({ deltaY: 90, timeStamp: 16 }))).toBe("swipe");
    expect(read(event({ deltaY: 4, timeStamp: 32 }))).toBe("swipe");
  });

  it("zooms with two fingers where a pinch never arrives", () => {
    const read = createWheelGestureReader({ pinch: false });
    expect(read(event({ deltaY: 6, timeStamp: 0 }))).toBe("wheel");
    expect(read(event({ deltaX: 40, deltaY: 0, timeStamp: 1000 }))).toBe("wheel");
    expect(read(event({ deltaY: -2.5, ctrlKey: true, timeStamp: 2000 }))).toBe("pinch");
  });

  it("reads ctrl + wheel as a pinch", () => {
    const read = createWheelGestureReader();
    expect(read(event({ deltaY: -2.5, ctrlKey: true }))).toBe("pinch");
  });
});
