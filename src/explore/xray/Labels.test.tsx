import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { Mesh, PerspectiveCamera, Vector3 } from "three";
import type { SceneLabel } from "./scene-specs";

const observed = vi.hoisted(() => ({ frame: null as ((state: { camera: PerspectiveCamera; clock: { elapsedTime: number } }) => void) | null, meshes: [] as (Mesh & { fillOpacity: number; outlineOpacity: number })[], rank: vi.fn(), reduced: false }));
vi.mock("@react-three/fiber", () => ({ useThree: () => () => undefined, useFrame: (frame: typeof observed.frame) => { observed.frame = frame; } }));
vi.mock("./motion", () => ({ useReducedMotion: () => observed.reduced }));
vi.mock("./visibility", async (importOriginal) => {
  const original = await importOriginal<typeof import("./visibility")>();
  return { ...original, selectVisibleLabels: (...args: Parameters<typeof original.selectVisibleLabels>) => { observed.rank(); return original.selectVisibleLabels(...args); } };
});
vi.mock("@react-three/drei", async () => {
  const React = await import("react");
  const Three = await import("three");
  return {
    Html: ({ children }: { children: React.ReactNode }) => children,
    Text: React.forwardRef<Mesh, { position: [number, number, number]; rotation?: [number, number, number] }>(function MockText({ position, rotation }, ref) {
      const [mesh] = React.useState(() => {
        const result = Object.assign(new Three.Mesh(), { fillOpacity: 1, outlineOpacity: 1 });
        observed.meshes.push(result);
        return result;
      });
      mesh.position.set(...position);
      if (rotation) mesh.rotation.set(...rotation);
      // R3F can detach and reattach a primitive ref when its props refresh.
      React.useImperativeHandle(ref, () => mesh);
      return null;
    }),
  };
});
import { Labels } from "./Labels";

const camera = new PerspectiveCamera();
camera.position.set(0, 1.6, 0);
camera.lookAt(new Vector3(0, 1.6, 3));
camera.updateMatrixWorld();
const items: SceneLabel[] = [{ id: "annotation", position: [0, 1.6, 3], text: "Clear", color: "#2563eb", size: 0.095, animate: true }];
function frame(time: number) { act(() => observed.frame?.({ camera, clock: { elapsedTime: time } })); }

afterEach(() => { cleanup(); observed.meshes = []; observed.reduced = false; observed.frame = null; vi.clearAllMocks(); });

describe("label frame lifecycle", () => {
  it("ranks at six Hz and keeps the same mesh and fade timing across samples", () => {
    render(<Labels items={items} halo="#ffffff" />);
    frame(0);
    expect(observed.meshes).toHaveLength(1);
    frame(0.125);
    expect(observed.rank).toHaveBeenCalledTimes(1);
    expect(observed.meshes[0]?.fillOpacity).toBeCloseTo(0.875);
    frame(0.2);
    expect(observed.rank).toHaveBeenCalledTimes(2);
    expect(observed.meshes).toHaveLength(1);
    frame(0.3);
    expect(observed.meshes[0]?.fillOpacity).toBe(1);
    expect(observed.meshes[0]?.rotation.x).toBe(0);
    expect(observed.meshes[0]?.rotation.z).toBe(0);
  });

  it("keeps floor text on its sampled plane and fades departures", () => {
    const surface: SceneLabel[] = [{ ...items[0]!, surface: true, rotation: [-Math.PI / 2, 0, Math.PI] }];
    const view = render(<Labels items={surface} halo="#ffffff" />);
    frame(0); frame(0.3);
    expect(observed.meshes[0]?.rotation.x).toBe(-Math.PI / 2);
    expect(observed.meshes[0]?.rotation.z).toBe(Math.PI);
    view.rerender(<Labels items={surface} halo="#ffffff" leaving={0.3} />);
    frame(0.425);
    expect(observed.meshes[0]?.fillOpacity).toBeCloseTo(0.5);
    frame(0.56);
    expect(observed.meshes[0]?.fillOpacity).toBe(0);
  });

  it("keeps surface meshes and their arrival timing when a sample refreshes", () => {
    const surface: SceneLabel[] = [{ ...items[0]!, surface: true, rotation: [-Math.PI / 2, 0, 0] }];
    const view = render(<Labels items={surface} halo="#ffffff" />);
    frame(0); frame(0.125);
    view.rerender(<Labels items={surface.map(item => ({ ...item }))} halo="#ffffff" />);
    frame(0.2); frame(0.3);
    expect(observed.meshes).toHaveLength(1);
    expect(observed.meshes[0]?.fillOpacity).toBe(1);
  });

  it("shows annotations immediately when reduced motion is preferred", () => {
    observed.reduced = true;
    render(<Labels items={items} halo="#ffffff" />);
    frame(0);
    frame(0.001);
    expect(observed.meshes[0]?.fillOpacity).toBe(1);
  });
  it("shows more than eight annotation labels together", () => {
    const annotations = Array.from({ length: 12 }, (_, index) => ({ ...items[0]!, id: `annotation:${index}` }));
    render(<Labels items={annotations} halo="#ffffff" />);
    frame(0); frame(0.3);
    expect(observed.meshes).toHaveLength(12);
    expect(observed.meshes.every(mesh => mesh.fillOpacity === 1)).toBe(true);
  });

  it("keeps overview stamps opaque at 30 m and fades nearby surface marks normally", () => {
    const stamps: SceneLabel[] = [
      { ...items[0]!, id: "overview", position: [0, 1.6, 30], surface: true, distanceFade: false },
      { ...items[0]!, id: "wall", position: [0, 1.6, 12], surface: true },
    ];
    render(<Labels items={stamps} halo="#ffffff" preselected />);
    frame(0); frame(0.3);
    expect(observed.meshes[0]?.fillOpacity).toBe(1);
    expect(observed.meshes[1]?.fillOpacity).toBeCloseTo(1 / 3);
  });

  it("can replace a two-mesh room stamp with one overview stamp between samples", () => {
    const surface = { ...items[0]!, surface: true };
    const view = render(<Labels items={[surface, { ...surface, id: "detail" }]} halo="#ffffff" preselected />);
    frame(0); frame(0.3);
    expect(() => view.rerender(<Labels items={[{ ...surface, distanceFade: false }]} halo="#ffffff" preselected />)).not.toThrow();
    frame(0.5);
  });
});
