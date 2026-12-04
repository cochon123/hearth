import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createEmptyHouse } from "@/core/samples/empty";
import type { Render3DContext } from "./contract";
import { lazy3DRenderer } from "./lazy-3d";

afterEach(cleanup);

it("loads a 3D renderer only when mounted, once, and forwards subsequent context changes", async () => {
  let resolve!: (renderer: (ctx: Render3DContext) => ReactNode) => void;
  const load = vi.fn(() => new Promise<(ctx: Render3DContext) => ReactNode>((done) => { resolve = done; }));
  const render3D = lazy3DRenderer(load);
  const model = createEmptyHouse();
  const ctx: Render3DContext = {
    model, levelId: model.levels[0]!.id, levelElevationMm: 0,
    isActive: true, selection: new Set(),
  };
  expect(load).not.toHaveBeenCalled();

  const view = render(render3D(ctx));
  expect(load).toHaveBeenCalledTimes(1);
  expect(view.container.childElementCount).toBe(0);
  await act(async () => {
    resolve((context) => <span>{context.opacity === undefined ? "Ready" : `Opacity ${context.opacity}`}</span>);
  });
  expect(screen.getByText("Ready")).toBeTruthy();
  view.rerender(render3D({ ...ctx, opacity: 0.5 }));
  expect(screen.getByText("Opacity 0.5")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});
