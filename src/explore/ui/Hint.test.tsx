import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorePose } from "../contracts";
import { useExploreStore } from "../store";
import { FirstVisitHint } from "./Hint";
import { useExploreUiStore } from "./ui-store";

const pose = (x: number, yaw = 0): ExplorePose => ({ position: [x, 1.6, 0], yaw, pitch: 0, levelId: null, roomId: null });

beforeEach(() => {
  vi.useFakeTimers();
  useExploreUiStore.setState({ hintDismissed: false });
  useExploreStore.getState().resetVisit();
  useExploreStore.setState({ pose: pose(0) });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FirstVisitHint", () => {
  it("says how to look, walk and go somewhere", () => {
    render(<FirstVisitHint enabled />);
    expect(screen.getByText(/look around/)).toBeTruthy();
    expect(screen.getAllByText(/walk/).length).toBeGreaterThan(0);
  });

  it("goes away once the person has walked or turned, and is remembered", () => {
    render(<FirstVisitHint enabled />);
    act(() => useExploreStore.getState().setPose(pose(0.3, 0.1)));
    act(() => vi.advanceTimersByTime(1000));
    expect(useExploreUiStore.getState().hintDismissed).toBe(false);
    act(() => useExploreStore.getState().setPose(pose(2.4)));
    act(() => vi.advanceTimersByTime(700));
    expect(useExploreUiStore.getState().hintDismissed).toBe(true);
  });

  it("goes away on its own after a while", () => {
    render(<FirstVisitHint enabled />);
    act(() => vi.advanceTimersByTime(9000));
    expect(useExploreUiStore.getState().hintDismissed).toBe(true);
  });

  it("waits while the controls are not showing", () => {
    render(<FirstVisitHint enabled={false} />);
    act(() => vi.advanceTimersByTime(20_000));
    expect(useExploreUiStore.getState().hintDismissed).toBe(false);
  });
});
