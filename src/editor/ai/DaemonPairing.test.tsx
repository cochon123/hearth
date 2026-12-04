import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DaemonPairing } from "./DaemonPairing";

describe("chatting from a browser", () => {
  afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
  });

  it("says Hearth must be open on this computer, and does not ask for a link or a code the desktop does not show", () => {
    render(<DaemonPairing />);
    expect(
      screen.getByText("Chatting from this browser needs Hearth open on this computer. You can still look at the house."),
    ).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByPlaceholderText(/paste/i)).toBeNull();
    expect(screen.queryByText(/paste/i)).toBeNull();
    expect(screen.queryByText(/link it gives you/i)).toBeNull();
    expect(screen.queryByText("Link this browser")).toBeNull();
  });
});
