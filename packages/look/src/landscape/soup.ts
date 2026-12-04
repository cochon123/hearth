import * as THREE from "three";
import type { MaterialKey, LandscapePiece, LookId } from "./contracts";
import { materialKeyString } from "./contracts";
import type { V3 } from "./mesh";
import { applyWorldUVs, keepMergeAttributes } from "./uv";

/** Anything that takes triangles with their own vertex normals. `Surf` qualifies too. */
export interface TriSink {
  smoothTri(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3): void;
}

/**
 * Triangle soup for vegetation and terrain. The same job as `Surf`, written
 * straight into typed arrays: a yard holds well over a hundred thousand
 * triangles and growing plain arrays through spread calls is the slowest part
 * of building it.
 */
export class Soup implements TriSink {
  private pos = new Float32Array(9 * 512);
  private nrm = new Float32Array(9 * 512);
  private used = 0;

  get triangles(): number {
    return this.used / 9;
  }

  private room(): void {
    if (this.used + 9 <= this.pos.length) return;
    const grow = (from: Float32Array) => { const next = new Float32Array(from.length * 2); next.set(from); return next; };
    this.pos = grow(this.pos); this.nrm = grow(this.nrm);
  }

  smoothTri(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3): void {
    this.room();
    const p = this.pos, n = this.nrm, i = this.used;
    p[i] = a[0]; p[i + 1] = a[1]; p[i + 2] = a[2]; p[i + 3] = b[0]; p[i + 4] = b[1]; p[i + 5] = b[2]; p[i + 6] = c[0]; p[i + 7] = c[1]; p[i + 8] = c[2];
    n[i] = na[0]; n[i + 1] = na[1]; n[i + 2] = na[2]; n[i + 3] = nb[0]; n[i + 4] = nb[1]; n[i + 5] = nb[2]; n[i + 6] = nc[0]; n[i + 7] = nc[1]; n[i + 8] = nc[2];
    this.used += 9;
  }

  /** Flat-shaded triangle. Degenerate ones are dropped. */
  tri(a: V3, b: V3, c: V3): void {
    const x = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const y = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const z = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(x, y, z);
    if (l < 1e-12) return;
    const n: V3 = [x / l, y / l, z / l];
    this.smoothTri(a, b, c, n, n, n);
  }

  /** Metre-scale UVs, like every other site piece. Empty soups return null. */
  geometry(): THREE.BufferGeometry | null {
    if (this.used < 9) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.pos.slice(0, this.used), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(this.nrm.slice(0, this.used), 3));
    return keepMergeAttributes(applyWorldUVs(geometry));
  }
}

/** The soups of one site, one per element and material, turned into pieces at the end. */
export class SoupSet {
  private groups = new Map<string, { elementId: string; material: MaterialKey; castShadow: boolean; soup: Soup }>();

  soup(name: string, look: LookId, castShadow: boolean, color?: string): Soup {
    const material: MaterialKey = { look, color };
    const key = `${name}|${materialKeyString(material)}|${castShadow ? 1 : 0}`;
    let group = this.groups.get(key);
    if (!group) { group = { elementId: `site:${name}`, material, castShadow, soup: new Soup() }; this.groups.set(key, group); }
    return group.soup;
  }

  toPieces(): LandscapePiece[] {
    const out: LandscapePiece[] = [];
    for (const { elementId, material, castShadow, soup } of this.groups.values()) {
      const geometry = soup.geometry();
      if (geometry) out.push({ elementId, levelId: null, layer: "site", geometry, material, castShadow, receiveShadow: true });
    }
    return out;
  }
}
