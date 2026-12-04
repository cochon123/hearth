import { describe, expect, it } from "vitest";
import { Effect, EffectPass } from "postprocessing";
import { PerspectiveCamera, type ShaderMaterial } from "three";
import { PLANTING_ID, nearPastBranches, setLensNear } from "./branches";

const leaf = (distance: number) => ({ distance, planting: true });
const wall = (distance: number) => ({ distance, planting: false });
const forward = { x: 0, y: 0, z: -1 };
/** A ray straight ahead, like the middle of the picture. */
const ahead = (...hits: { distance: number; planting: boolean }[]) => ({ direction: forward, hits });
/** A ray `cos` of the way ahead, out toward a corner of the picture. */
const aside = (cos: number, ...hits: { distance: number; planting: boolean }[]) => ({
  direction: { x: Math.sqrt(1 - cos * cos), y: 0, z: -cos },
  hits,
});

describe("pictures taken from inside a tree", () => {
  it("leave the lens alone when nothing grows in front of it", () => {
    expect(nearPastBranches([ahead(wall(4)), ahead(wall(6)), ahead()], forward, 0.05)).toBeNull();
  });

  it("start just past the leaves around the camera", () => {
    const start = nearPastBranches([ahead(leaf(0.4), leaf(1.6), wall(9)), ahead(leaf(0.8), leaf(2.1)), ahead(wall(12))], forward, 0.05);
    expect(start).toBeCloseTo(2.35);
  });

  it("never cut into the house or the ground behind the leaves", () => {
    const start = nearPastBranches([ahead(leaf(0.5), leaf(2.8), wall(3)), ahead(wall(2))], forward, 0.05)!;
    expect(start).toBeCloseTo(1.7);
    expect(start).toBeLessThan(2);
  });

  it("stop short of the house even where leaves fill the rest of the frame", () => {
    expect(nearPastBranches([ahead(wall(1.2), leaf(3)), ahead(leaf(5))], forward, 0.05)).toBeCloseTo(1.02);
    expect(nearPastBranches([ahead(wall(0.04)), ahead(leaf(0.5))], forward, 0.05)).toBeNull();
  });

  it("measure a wall seen toward a corner by how far ahead it is, not how far along the ray", () => {
    // 4 m out along a corner of the wide lens is under 2.9 m ahead: the leaves at 3 m must not push past it.
    const start = nearPastBranches([ahead(leaf(3)), aside(0.716, wall(4))], forward, 0.05)!;
    expect(start).toBeCloseTo(4 * 0.716 * 0.85);
    expect(start).toBeLessThan(4 * 0.716);
  });

  it("leave a tree further out than the branches' reach in the picture", () => {
    expect(nearPastBranches([ahead(leaf(7), wall(20))], forward, 0.05)).toBeNull();
  });

  it("treat trees, hedges and beds as planting, and paths and the ground as solid", () => {
    for (const id of ["site:garden-bark", "site:garden-fresh", "site:hedges", "site:grove-deep", "site:bloom-2", "site:beds"]) expect(PLANTING_ID.test(id)).toBe(true);
    for (const id of ["site:ground", "site:entrance-path", "site:well-w1", "wall-1"]) expect(PLANTING_ID.test(id)).toBe(false);
  });

  it("hand the moved lens back to the post effects, so depth still turns into the right distance", () => {
    const camera = new PerspectiveCamera(46, 1.5, 0.05, 400);
    const pass = new EffectPass(camera, new Effect("depth-reader", "void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { outputColor = inputColor; }"));
    // What EffectComposer.setMainCamera does for each of its passes; a composer itself needs a renderer.
    const composer = { setMainCamera: (lens: PerspectiveCamera) => { pass.mainCamera = lens; } };
    const { uniforms } = pass.fullscreenMaterial as ShaderMaterial;
    // Moving the near plane alone leaves the effects reading the old one.
    camera.near = 2.4;
    expect(uniforms.cameraNear!.value).toBe(0.05);
    setLensNear(camera, 2.4, composer);
    expect(camera.near).toBe(2.4);
    expect(uniforms.cameraNear!.value).toBe(2.4);
    setLensNear(camera, 0.05, composer);
    expect(uniforms.cameraNear!.value).toBe(0.05);
  });
});
