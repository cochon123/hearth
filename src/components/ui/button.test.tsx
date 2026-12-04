import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./button";
import { ControlLabelsProvider } from "./control-labels";

afterEach(cleanup);

const classesOf = (size: React.ComponentProps<typeof Button>["size"]) => {
  render(<Button size={size} label="x">x</Button>);
  return screen.getByRole("button").className;
};

describe("Button names", () => {
  it("refuses an icon button with no name, in its type", () => {
    // @ts-expect-error an icon size needs a label or an aria-label
    render(<Button size="icon-sm" />);
    render(<Button size="icon-sm" label="Undo" />);
    render(<Button size="icon-sm" aria-label="Redo" />);
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Redo" })).toBeTruthy();
  });
});

describe("Button on a touchscreen", () => {
  it.each(["tab", "xs"] as const)("makes the %s size 44px tall and wide", (size) => {
    const c = classesOf(size);
    expect(c).toContain("pointer-coarse:h-touch");
    expect(c).toContain("pointer-coarse:min-w-touch");
  });

  it("lets the auto size grow with its words but never go under 44px", () => {
    const c = classesOf("auto");
    expect(c).toContain("h-auto");
    expect(c).toContain("pointer-coarse:min-h-touch");
    expect(c).not.toContain("pointer-coarse:h-touch");
  });
});

describe("Button words", () => {
  it("keeps an icon button's words as its name and does not print them", () => {
    render(
      <Button label="Undo" size="icon">
        <svg />
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Undo" });
    expect(button.textContent).toBe("");
  });

  it("keeps an accessible name that was already set", () => {
    render(
      <Button label="Short" aria-label="Leave the walkthrough">
        Leave
      </Button>,
    );
    expect(screen.getByRole("button", { name: "Leave the walkthrough" })).toBeTruthy();
  });

  it("prints the words when labels stay on and the button has none of its own", () => {
    render(
      <ControlLabelsProvider value="always">
        <Button label="Undo" size="icon">
          <svg />
        </Button>
      </ControlLabelsProvider>,
    );
    expect(screen.getByRole("button", { name: "Undo" }).textContent).toBe("Undo");
  });

  it("keeps a familiar icon an icon when labels stay on, and still names it", () => {
    render(
      <ControlLabelsProvider value="always">
        <Button label="Remove" words="Remove" size="icon-xs" familiar>
          <svg />
        </Button>
      </ControlLabelsProvider>,
    );
    const button = screen.getByRole("button", { name: "Remove" });
    expect(button.textContent).toBe("");
    expect(button.hasAttribute("data-words")).toBe(false);
  });

  it("keeps a familiar icon named by its aria-label, at its icon size", () => {
    render(
      <ControlLabelsProvider value="always">
        <Button aria-label="Zoom in" size="icon" familiar>
          <svg />
        </Button>
      </ControlLabelsProvider>,
    );
    const button = screen.getByRole("button", { name: "Zoom in" });
    expect(button.textContent).toBe("");
    expect(button.getAttribute("data-size")).toBe("icon");
  });
});
