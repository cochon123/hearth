import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SlidingSegment } from "./SlidingSegment";

const items = [
  { id: "plan", label: "Plan" },
  { id: "three", label: "3D" },
  { id: "split", label: "Split" },
] as const;

describe("sliding segment", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps the pill under the chosen tab when the bar resizes later", () => {
    const watchers: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { watchers.push(callback); }
      observe() {}
      disconnect() {}
    });
    const lefts: Record<string, number> = { Plan: 4, "3D": 60, Split: 100 };
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return lefts[this.textContent ?? ""] ?? 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => 40);
    const view = render(<SlidingSegment label="View" items={items} value="plan" onChange={() => undefined} />);
    const pill = view.container.querySelector("span[aria-hidden]") as HTMLElement;
    view.rerender(<SlidingSegment label="View" items={items} value="split" onChange={() => undefined} />);
    expect(pill.style.transform).toBe("translateX(100px)");
    // Closing the sidebar resizes the bar; the watcher was made while Plan was chosen.
    act(() => watchers.forEach((watch) => watch()));
    expect(pill.style.transform).toBe("translateX(100px)");
    view.rerender(<SlidingSegment label="View" items={items.slice(0, 2)} value="split" onChange={() => undefined} />);
    expect(pill.style.opacity).toBe("0");
  });

  it("chooses the next view with the right arrow, and the previous with the left", () => {
    const onChange = vi.fn();
    const view = render(<SlidingSegment label="View" items={items} value="plan" onChange={onChange} />);
    fireEvent.keyDown(view.getByRole("radio", { name: "Plan" }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("three");
    onChange.mockClear();
    view.rerender(<SlidingSegment label="View" items={items} value="three" onChange={onChange} />);
    fireEvent.keyDown(view.getByRole("radio", { name: "3D" }), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenCalledWith("plan");
  });
});
