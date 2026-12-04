import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZoomableImage } from "./ZoomableImage";

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      top: 0,
      left: 0,
      right: 400,
      bottom: 300,
      toJSON() {
        return {};
      },
    };
  };
});

describe("ZoomableImage", () => {
  it("zooms in around a click and returns to fit on the next click", () => {
    render(<ZoomableImage src="data:image/png;base64,abc" name="site photo" />);
    const img = screen.getByAltText("site photo") as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: 1200 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: 800 });
    fireEvent.load(img);

    const viewport = screen.getByRole("region", { name: "site photo, zoomable picture" });
    expect(viewport.style.cursor).toBe("zoom-in");
    expect(viewport.style.overflow).toBe("hidden");
    expect(viewport.style.scrollbarWidth).toBe("none");
    expect(screen.getByText("100% zoom")).toBeTruthy();

    fireEvent.click(viewport, { clientX: 80, clientY: 40 });
    expect(viewport.getAttribute("data-zoomed")).toBe("true");
    expect(viewport.style.cursor).toBe("grab");
    expect(viewport.style.overflow).toBe("auto");
    expect(screen.getByText("200% zoom")).toBeTruthy();

    fireEvent.click(viewport, { clientX: 80, clientY: 40 });
    expect(viewport.getAttribute("data-zoomed")).toBeNull();
    expect(viewport.style.cursor).toBe("zoom-in");
    expect(screen.getByText("100% zoom")).toBeTruthy();
  });
});
