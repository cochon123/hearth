import { describe, expect, it } from "vitest";
import { BoxGeometry, Matrix4, Vector3 } from "three";
import { assemblePieces, disposeBatch } from "./assemble";
import { mirrorPlanes, createMirrors } from "./mirrors";

describe("installed mirrors", () => {
  it("recovers real planes after rotation and translation, without retaining side faces", () => {
    const geometry = new BoxGeometry(.6, 1.5, .012);
    geometry.applyMatrix4(new Matrix4().makeRotationY(.65).setPosition(3, 1.1, -2));
    const batches = assemblePieces([{ geometry, elementId: "mirror", layer: "furniture", levelId: "upper", material: { look: "mirror" }, castShadow: false, receiveShadow: true }]);
    const planes = mirrorPlanes(batches[0]!, batches[0]!.ranges[0]!);
    expect(planes).toHaveLength(2);
    for (const plane of planes) {
      plane.geometry.computeBoundingBox();
      const size = plane.geometry.boundingBox!.getSize(new Vector3());
      expect(size.x).toBeCloseTo(.6); expect(size.y).toBeCloseTo(1.5); expect(size.z).toBeLessThan(1e-6);
      expect(plane.center.y).toBeCloseTo(1.1);
      expect(Math.abs(new Vector3(0, 0, 1).applyQuaternion(plane.rotation).x)).toBeCloseTo(Math.sin(.65));
      plane.geometry.dispose();
    }
    const mirrors = createMirrors(batches[0]!, []);
    for (const mirror of mirrors) { expect(mirror.getRenderTarget().width).toBe(512); mirror.dispose(); mirror.geometry.dispose(); }
    batches.forEach(disposeBatch);
  });
});
