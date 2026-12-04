import * as THREE from "three";
import {
  BASE,
  CENTER,
  EAVE_Y,
  ELECTRICAL,
  FIXTURES,
  HVAC,
  LIGHTS,
  OUTDOOR_UNIT,
  PANEL_AT,
  PITCH,
  PLUMBING,
  REGISTERS,
  RIDGE_Y,
  ROOMS,
  TAN,
  TREES,
  WALLS,
  WING_H,
  type Run,
  type Vec3,
  type Wall,
} from "./house-model";

/* ---- Palette ---------------------------------------------------------- */

export const PAPER = new THREE.Color("#F3ECE2");
export const DUSK = new THREE.Color("#11171A");
const INK = "#11171A";

/* ---- Small helpers ---------------------------------------------------- */

const v3 = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);

function std(color: string, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, ...extra });
}

function seamTexture() {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 4;
  const g = c.getContext("2d")!;
  g.fillStyle = "#c4643e";
  g.fillRect(0, 0, 64, 4);
  g.fillStyle = "#d9825a";
  g.fillRect(0, 0, 4, 4);
  g.fillStyle = "#9f4a2b";
  g.fillRect(4, 0, 2, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function radialTexture(inner: string) {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A polyline with softened corners, so pipes and ducts bend like the real thing. */
function polyCurve(points: Vec3[], radius = 0.2) {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const v = points.map(v3);
  let prev = v[0]!.clone();
  for (let i = 1; i < v.length; i++) {
    const cur = v[i]!;
    const next = v[i + 1];
    if (next) {
      const d1 = cur.clone().sub(prev);
      const d2 = next.clone().sub(cur);
      const r = Math.min(radius, d1.length() / 2, d2.length() / 2);
      const a = cur.clone().sub(d1.normalize().multiplyScalar(r));
      const b = cur.clone().add(d2.normalize().multiplyScalar(r));
      path.add(new THREE.LineCurve3(prev, a));
      path.add(new THREE.QuadraticBezierCurve3(a, cur.clone(), b));
      prev = b;
    } else {
      path.add(new THREE.LineCurve3(prev, cur.clone()));
    }
  }
  return path;
}

export type Grower = { mesh: THREE.Mesh; segments: number; radial: number };

function tube(run: Run, mat: THREE.Material, radial = 10): Grower {
  const path = polyCurve(run.points, Math.max(0.12, run.r * 2.5));
  const segments = Math.max(8, Math.ceil(path.getLength() * 16));
  const geom = new THREE.TubeGeometry(path, segments, run.r, radial, false);
  geom.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = true;
  return { mesh, segments, radial };
}

export function growTo(g: Grower, k: number) {
  const n = Math.floor(THREE.MathUtils.clamp(k, 0, 1) * g.segments) * g.radial * 6;
  g.mesh.geometry.setDrawRange(0, n);
  g.mesh.visible = n > 0;
}

/* ---- Walls ------------------------------------------------------------ */

function wallShape(w: Wall) {
  const len = w.to - w.from;
  const shape = new THREE.Shape();
  const doors = w.openings
    .filter((o) => o.sill === 0)
    .map((o) => ({ a: o.a - w.from, b: o.b - w.from, h: o.h }))
    .sort((p, q) => p.a - q.a);
  shape.moveTo(0, 0);
  for (const d of doors) {
    shape.lineTo(d.a, 0);
    shape.lineTo(d.a, d.h);
    shape.lineTo(d.b, d.h);
    shape.lineTo(d.b, 0);
  }
  shape.lineTo(len, 0);
  shape.lineTo(len, w.h);
  shape.lineTo(0, w.h);
  shape.lineTo(0, 0);
  for (const o of w.openings) {
    if (o.sill === 0) continue;
    const a = o.a - w.from;
    const b = o.b - w.from;
    const hole = new THREE.Path();
    hole.moveTo(a, o.sill);
    hole.lineTo(a, o.sill + o.h);
    hole.lineTo(b, o.sill + o.h);
    hole.lineTo(b, o.sill);
    hole.lineTo(a, o.sill);
    shape.holes.push(hole);
  }
  return shape;
}

function placeOnWall(obj: THREE.Object3D, w: Wall) {
  if (w.axis === "x") {
    obj.position.set(w.from, BASE, w.at);
  } else {
    obj.position.set(w.at, BASE, w.from);
    obj.rotation.y = -Math.PI / 2;
  }
}

/* ---- Build ------------------------------------------------------------ */

export type Reveal = { obj: THREE.Object3D; at: number; kind: "rise" | "pop" | "drop"; base?: THREE.Vector3 };
export type PlanStroke = { mesh: THREE.Mesh; start: number; end: number; wall: number };

export type HouseBuild = {
  root: THREE.Group;
  mats: {
    arch: THREE.MeshStandardMaterial[];
    glass: THREE.MeshStandardMaterial;
    light: THREE.MeshStandardMaterial;
    ember: THREE.MeshStandardMaterial;
    plan: THREE.MeshBasicMaterial;
    tints: THREE.MeshBasicMaterial[];
    edges: THREE.LineBasicMaterial;
    ground: THREE.ShadowMaterial;
    grid: THREE.Material[];
    spill: THREE.MeshBasicMaterial;
    scan: THREE.MeshBasicMaterial;
    systems: THREE.MeshStandardMaterial[];
  };
  slab: THREE.Group;
  planLayer: THREE.Group;
  planStrokes: PlanStroke[];
  walls: Reveal[];
  windows: Reveal[];
  roof: Reveal[];
  land: Reveal[];
  structure: Reveal[];
  plumbing: Grower[];
  electrical: Grower[];
  electricalBits: Reveal[];
  hvac: Grower[];
  hvacBits: Reveal[];
  fixtures: Reveal[];
  scan: THREE.Mesh;
  emberLight: THREE.PointLight;
  dispose: () => void;
};

export function buildHouse(): HouseBuild {
  const root = new THREE.Group();

  const seam = seamTexture();
  if (seam) seam.repeat.set(18, 1);

  const wallMat = std("#F7F2EB");
  const innerMat = std("#EEE7DD");
  const slabMat = std("#DAD1C4");
  const roofMat = std("#C4643E", { map: seam, roughness: 0.7, color: "#ffffff" });
  const flatRoofMat = std("#E7DED2");
  const chimneyMat = std("#A2512F");
  const frameMat = std("#2B3539", { roughness: 0.5 });
  const deckMat = std("#D6B089", { roughness: 0.8 });
  const glass = std("#9DB3BD", {
    roughness: 0.08,
    metalness: 0.35,
    transparent: true,
    opacity: 0.55,
    emissive: new THREE.Color("#FFB45C"),
    emissiveIntensity: 0,
    side: THREE.DoubleSide,
  });
  const light = std("#FFE3B0", { emissive: new THREE.Color("#FFB45C"), emissiveIntensity: 0.4 });
  const ember = std("#3A2A22", { emissive: new THREE.Color("#FF7A2F"), emissiveIntensity: 0 });
  const treeMat = std("#C8D1BB", { flatShading: true, roughness: 0.95 });
  const trunkMat = std("#A08C74");
  const stoneMat = std("#D5CBBE");
  const edges = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0, depthWrite: false });
  const plan = new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 1, depthWrite: false });
  // Shadows only: the page colour shows through, so the ground meets the paper seamlessly.
  const ground = new THREE.ShadowMaterial({ color: "#4A3726", opacity: 0.26, depthWrite: false });

  const arch = [wallMat, innerMat, slabMat, roofMat, flatRoofMat, chimneyMat, frameMat, deckMat];

  const withEdges = (mesh: THREE.Mesh, threshold = 25) => {
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, threshold), edges);
    lines.raycast = () => {};
    mesh.add(lines);
    return mesh;
  };

  const box = (size: Vec3, mat: THREE.Material, at: Vec3, opts: { edges?: boolean; bottom?: boolean } = {}) => {
    const g = new THREE.BoxGeometry(size[0], size[1], size[2]);
    if (opts.bottom) g.translate(0, size[1] / 2, 0);
    const m = new THREE.Mesh(g, mat);
    m.position.set(at[0], at[1], at[2]);
    m.castShadow = true;
    m.receiveShadow = true;
    if (opts.edges) withEdges(m);
    return m;
  };

  /* Ground, grid, light spill ------------------------------------------ */

  const groundMesh = new THREE.Mesh(new THREE.CircleGeometry(90, 64), ground);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  root.add(groundMesh);

  const grid = new THREE.GridHelper(48, 48, INK, INK);
  const gridMats = (Array.isArray(grid.material) ? grid.material : [grid.material]) as THREE.Material[];
  for (const m of gridMats) {
    m.transparent = true;
    m.opacity = 0.07;
    m.depthWrite = false;
  }
  grid.position.set(CENTER[0], 0.004, CENTER[2]);
  root.add(grid);

  const spillTex = radialTexture("rgba(255,170,90,1)");
  const spill = new THREE.MeshBasicMaterial({
    map: spillTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  for (const [x, z, sx, sz] of [
    [5.5, 6.4, 7, 5],
    [10.8, 0.8, 5, 7],
    [-0.1, 5.6, 3, 3.5],
    [1.6, 5.2, 2.6, 2.6],
    [-3.4, 5.2, 2.6, 2.6],
  ] as const) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), spill);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.02, z);
    m.renderOrder = 2;
    root.add(m);
  }

  /* Plan layer: strokes, room tints ------------------------------------ */

  const planLayer = new THREE.Group();
  root.add(planLayer);
  const planStrokes: PlanStroke[] = [];

  WALLS.forEach((w, wi) => {
    const len = w.to - w.from;
    const gaps = w.openings.map((o) => [o.a - w.from, o.b - w.from] as const).sort((a, b) => a[0] - b[0]);
    const solids: [number, number, number][] = [];
    let cursor = 0;
    for (const [a, b] of gaps) {
      if (a > cursor) solids.push([cursor, a, w.t]);
      solids.push([a, b, 0.05]);
      cursor = b;
    }
    if (cursor < len) solids.push([cursor, len, w.t]);
    const g = new THREE.Group();
    placeOnWall(g, w);
    g.position.y = 0.012;
    for (const [s0, s1, thick] of solids) {
      const geom = new THREE.BoxGeometry(1, 0.01, thick);
      geom.translate(0.5, 0, 0);
      const m = new THREE.Mesh(geom, plan);
      m.position.x = s0;
      m.scale.x = 0.0001;
      m.renderOrder = 3;
      g.add(m);
      planStrokes.push({ mesh: m, start: s0 / len, end: s1 / len, wall: wi });
      m.userData.len = s1 - s0;
    }
    planLayer.add(g);
  });

  const tints: THREE.MeshBasicMaterial[] = [];
  for (const r of ROOMS) {
    const [x0, x1, z0, z1] = r.rect;
    const mat = new THREE.MeshBasicMaterial({ color: r.tint, transparent: true, opacity: 0, depthWrite: false });
    tints.push(mat);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set((x0 + x1) / 2, 0.008, (z0 + z1) / 2);
    m.renderOrder = 1;
    planLayer.add(m);
  }

  /* Slab ---------------------------------------------------------------- */

  const slab = new THREE.Group();
  slab.add(box([8.4, BASE, 7.4], slabMat, [-1, 0, 0], { edges: true, bottom: true }));
  slab.add(box([5.2, BASE, 5.9], slabMat, [5.6, 0, 0.75], { edges: true, bottom: true }));
  root.add(slab);

  /* Walls, openings ------------------------------------------------------ */

  const walls: Reveal[] = [];
  const windows: Reveal[] = [];

  WALLS.forEach((w, wi) => {
    const geom = new THREE.ExtrudeGeometry(wallShape(w), { depth: w.t, bevelEnabled: false, curveSegments: 1 });
    geom.translate(0, 0, -w.t / 2);
    const mesh = new THREE.Mesh(geom, w.interior ? innerMat : wallMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    withEdges(mesh, 30);
    const g = new THREE.Group();
    placeOnWall(g, w);
    g.add(mesh);
    g.scale.y = 0.0001;
    root.add(g);
    walls.push({ obj: g, at: wi / WALLS.length, kind: "rise" });

    for (const o of w.openings) {
      const wd = o.b - o.a;
      const cx = o.a - w.from + wd / 2;
      const isDoor = o.sill === 0;
      if (isDoor && wd > 1.5) continue; // a wide opening, not a door
      const win = new THREE.Group();
      win.position.set(cx, o.sill + o.h / 2, 0);

      const f = 0.06;
      if (isDoor) {
        win.add(box([f, o.h, 0.1], frameMat, [-wd / 2 + f / 2, 0, 0]));
        win.add(box([f, o.h, 0.1], frameMat, [wd / 2 - f / 2, 0, 0]));
        win.add(box([wd, f, 0.1], frameMat, [0, o.h / 2 - f / 2, 0]));
      } else {
        const outer = new THREE.Shape();
        outer.moveTo(-wd / 2, -o.h / 2);
        outer.lineTo(wd / 2, -o.h / 2);
        outer.lineTo(wd / 2, o.h / 2);
        outer.lineTo(-wd / 2, o.h / 2);
        outer.lineTo(-wd / 2, -o.h / 2);
        const inner = new THREE.Path();
        inner.moveTo(-wd / 2 + f, -o.h / 2 + f);
        inner.lineTo(-wd / 2 + f, o.h / 2 - f);
        inner.lineTo(wd / 2 - f, o.h / 2 - f);
        inner.lineTo(wd / 2 - f, -o.h / 2 + f);
        inner.lineTo(-wd / 2 + f, -o.h / 2 + f);
        outer.holes.push(inner);
        const fg = new THREE.ExtrudeGeometry(outer, { depth: 0.1, bevelEnabled: false, curveSegments: 1 });
        fg.translate(0, 0, -0.05);
        const frame = new THREE.Mesh(fg, frameMat);
        frame.castShadow = true;
        win.add(frame);
      }

      if (isDoor) {
        const leaf = box([wd - 2 * f, o.h - f, 0.05], frameMat, [0, -f / 2, 0.02]);
        win.add(leaf);
        const knob = box([0.04, 0.04, 0.08], ember, [wd / 2 - 0.16, -0.1, 0.06]);
        win.add(knob);
      } else {
        const pane = new THREE.Mesh(new THREE.PlaneGeometry(wd - 2 * f, o.h - 2 * f), glass);
        win.add(pane);
        const bays = Math.floor(wd / 1.1);
        for (let i = 1; i < bays; i++) {
          win.add(box([0.05, o.h - 2 * f, 0.08], frameMat, [-wd / 2 + (wd * i) / bays, 0, 0]));
        }
      }
      win.scale.setScalar(0.0001);
      g.add(win);
      windows.push({ obj: win, at: windows.length, kind: "pop" });
    }
  });
  const winCount = windows.length;
  for (const w of windows) w.at /= winCount;

  /* Canopy posts belong with the walls. */
  for (const x of [3.3, 8.05]) {
    const post = box([0.18, WING_H, 0.18], deckMat, [x, BASE, 5.3], { edges: true, bottom: true });
    const g = new THREE.Group();
    g.add(post);
    g.scale.y = 0.0001;
    root.add(g);
    walls.push({ obj: g, at: 1, kind: "rise" });
  }

  /* Roof ----------------------------------------------------------------- */

  const roof: Reveal[] = [];
  const addRoof = (obj: THREE.Object3D, at: number, kind: Reveal["kind"]) => {
    root.add(obj);
    roof.push({ obj, at, kind, base: obj.position.clone() });
    if (kind === "rise") obj.scale.y = 0.0001;
    else obj.visible = false;
  };

  for (const x of [-5.125, 2.875]) {
    const tri = new THREE.Shape();
    const half = 3.625;
    tri.moveTo(-half, 0);
    tri.lineTo(half, 0);
    tri.lineTo(0, half * TAN);
    tri.lineTo(-half, 0);
    const g = new THREE.ExtrudeGeometry(tri, { depth: 0.25, bevelEnabled: false });
    const m = new THREE.Mesh(g, wallMat);
    m.castShadow = true;
    m.receiveShadow = true;
    withEdges(m);
    m.rotation.y = Math.PI / 2;
    const grp = new THREE.Group();
    grp.position.set(x, EAVE_Y, 0);
    grp.add(m);
    addRoof(grp, 0, "rise");
  }

  const run = 3.5 + 0.5;
  const slope = run / Math.cos(PITCH);
  const th = 0.18;
  for (const side of [1, -1]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(8.65, th, slope), roofMat);
    panel.castShadow = true;
    panel.receiveShadow = true;
    withEdges(panel);
    panel.rotation.x = side * PITCH;
    const nz = side * Math.sin(PITCH) * (th / 2);
    const ny = Math.cos(PITCH) * (th / 2);
    panel.position.set(-1.175, RIDGE_Y - (run / 2) * TAN + ny, side * (run / 2) + nz);
    addRoof(panel, side === 1 ? 0.3 : 0.45, "drop");
  }
  addRoof(box([8.7, 0.12, 0.34], chimneyMat, [-1.175, RIDGE_Y + 0.2, 0]), 0.62, "drop");

  const flat = box([5.45, 0.28, 8.0], flatRoofMat, [5.6, BASE + WING_H, 1.62], { edges: true, bottom: true });
  addRoof(flat, 0.5, "drop");

  const chimney = new THREE.Group();
  chimney.add(box([0.75, RIDGE_Y + 1.0, 0.9], chimneyMat, [-5.42, 0, 0], { edges: true, bottom: true }));
  chimney.add(box([0.9, 0.14, 1.05], frameMat, [-5.42, RIDGE_Y + 1.0, 0], { bottom: true }));
  const emberCap = box([0.5, 0.06, 0.62], ember, [-5.42, RIDGE_Y + 1.14, 0], { bottom: true });
  chimney.add(emberCap);
  addRoof(chimney, 0.75, "rise");

  const emberLight = new THREE.PointLight("#FF8A3D", 0, 6, 1.6);
  emberLight.position.set(-5.42, RIDGE_Y + 1.6, 0);
  root.add(emberLight);

  /* Landscape ------------------------------------------------------------ */

  const land: Reveal[] = [];
  slab.add(box([5.35, BASE - 0.04, 2.1], deckMat, [5.67, 0, 4.55], { edges: true, bottom: true }));
  for (let i = 0; i < 5; i++) {
    const s = box([0.9, 0.06, 0.55], stoneMat, [-0.1 + (i % 2 ? 0.12 : -0.08), 0, 4.3 + i * 0.95], { bottom: true });
    s.scale.setScalar(0.0001);
    root.add(s);
    land.push({ obj: s, at: 0.1 + i * 0.06, kind: "pop" });
  }
  TREES.forEach((t, i) => {
    const g = new THREE.Group();
    g.position.set(t.at[0], 0, t.at[2]);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, t.h, 6), trunkMat);
    trunk.position.y = t.h / 2;
    trunk.castShadow = true;
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(t.r, 1), treeMat);
    crown.position.y = t.h + t.r * 0.8;
    crown.scale.y = 1.15;
    crown.castShadow = true;
    crown.receiveShadow = true;
    g.add(trunk, crown);
    g.scale.setScalar(0.0001);
    root.add(g);
    land.push({ obj: g, at: 0.3 + (i / TREES.length) * 0.7, kind: "pop" });
  });

  /* Structure ----------------------------------------------------------- */

  const timber = std("#C98D52", { emissive: new THREE.Color("#7A3F12"), emissiveIntensity: 0.35, roughness: 0.6 });
  const structure: Reveal[] = [];
  const addStruct = (obj: THREE.Object3D, at: number) => {
    obj.scale.setScalar(0.0001);
    root.add(obj);
    structure.push({ obj, at, kind: "pop" });
  };
  addStruct(box([8.2, 0.34, 0.2], timber, [-1, RIDGE_Y - 0.36, 0]), 0);
  const rafterLen = 3.62 / Math.cos(PITCH);
  let ri = 0;
  for (let x = -4.7; x <= 2.75; x += 0.93) {
    for (const side of [1, -1]) {
      const r = box([0.07, 0.2, rafterLen], timber, [x, 0, 0]);
      r.rotation.x = side * PITCH;
      r.position.set(x, RIDGE_Y - 0.28 - (3.62 / 2) * TAN, side * (3.62 / 2));
      addStruct(r, 0.1 + (ri++ / 18) * 0.55);
    }
  }
  addStruct(box([5.3, 0.3, 0.2], timber, [5.68, BASE + WING_H - 0.15, 5.3]), 0.55);
  addStruct(box([3.9, 0.25, 0.2], timber, [5.45, BASE + 2.75 + 0.14, 3.5]), 0.6);
  for (let x = 3.5; x <= 7.9; x += 0.72) {
    addStruct(box([0.07, 0.2, 7.4], timber, [x, BASE + WING_H - 0.12, 1.65]), 0.65 + ((x - 3.5) / 4.4) * 0.35);
  }

  /* Plumbing, electrical, HVAC ----------------------------------------- */

  const sys = (color: string, glow = 0.35, extra: THREE.MeshStandardMaterialParameters = {}) =>
    std(color, { emissive: new THREE.Color(color), emissiveIntensity: glow, roughness: 0.45, ...extra });

  const systems: THREE.MeshStandardMaterial[] = [timber];
  const plumbing: Grower[] = [];
  for (const group of PLUMBING) {
    const mat = sys(group.color, 0.3);
    systems.push(mat);
    for (const r of group.runs) {
      const g = tube(r, mat);
      root.add(g.mesh);
      plumbing.push(g);
    }
  }

  const fixtureMat = std("#FFFFFF", { roughness: 0.3 });
  const fixtures: Reveal[] = FIXTURES.map((f, i) => {
    const geom = f.round
      ? new THREE.CylinderGeometry(f.size[0] / 2, f.size[0] / 2, f.size[1], 18).translate(0, f.size[1] / 2, 0)
      : new THREE.BoxGeometry(f.size[0], f.size[1], f.size[2]).translate(0, f.size[1] / 2, 0);
    const m = new THREE.Mesh(geom, fixtureMat);
    m.position.set(f.at[0], f.at[1], f.at[2]);
    m.castShadow = true;
    m.scale.setScalar(0.0001);
    root.add(m);
    return { obj: m, at: i / FIXTURES.length, kind: "pop" as const };
  });

  const voltMat = sys("#EAA530", 0.5);
  systems.push(voltMat);
  const electrical = ELECTRICAL.map((r) => {
    const g = tube(r, voltMat, 8);
    root.add(g.mesh);
    return g;
  });
  const electricalBits: Reveal[] = [];
  const panel = box([0.08, 0.62, 0.42], frameMat, PANEL_AT);
  panel.scale.setScalar(0.0001);
  root.add(panel);
  electricalBits.push({ obj: panel, at: 0, kind: "pop" });
  LIGHTS.forEach((p, i) => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), light);
    s.position.set(p[0], p[1], p[2]);
    s.scale.setScalar(0.0001);
    root.add(s);
    electricalBits.push({ obj: s, at: 0.4 + i * 0.12, kind: "pop" });
  });

  const airMat = sys("#7F98A5", 0.18, { metalness: 0.55, roughness: 0.35 });
  systems.push(airMat);
  const hvac = HVAC.map((r) => {
    const g = tube(r, airMat, 8);
    root.add(g.mesh);
    return g;
  });
  const hvacBits: Reveal[] = [];
  const unit = new THREE.Group();
  unit.position.set(OUTDOOR_UNIT[0], 0, OUTDOOR_UNIT[2]);
  unit.add(box([1.05, 0.8, 0.42], std("#D9DEE0", { roughness: 0.5 }), [0, 0, 0], { bottom: true }));
  const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 24), frameMat);
  fan.rotation.x = Math.PI / 2;
  fan.position.set(0.12, 0.42, -0.22);
  unit.add(fan);
  unit.scale.setScalar(0.0001);
  root.add(unit);
  hvacBits.push({ obj: unit, at: 0, kind: "pop" });
  REGISTERS.forEach((p, i) => {
    const r = box([0.42, 0.04, 0.26], airMat, p);
    r.scale.setScalar(0.0001);
    root.add(r);
    hvacBits.push({ obj: r, at: 0.5 + i * 0.1, kind: "pop" });
  });

  /* Rule check sweep ------------------------------------------------------ */

  const scanTex = radialTexture("rgba(255,160,80,1)");
  const scan = new THREE.Mesh(
    new THREE.PlaneGeometry(19, 15),
    new THREE.MeshBasicMaterial({
      color: "#FF9A4D",
      map: scanTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  scan.rotation.x = -Math.PI / 2;
  scan.position.set(CENTER[0], 0, CENTER[2]);
  scan.visible = false;
  root.add(scan);

  const dispose = () => {
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
    });
    const mats = new Set<THREE.Material>();
    root.traverse((o) => {
      const mat = (o as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((x) => mats.add(x));
      else if (mat) mats.add(mat);
    });
    mats.forEach((m) => m.dispose());
    seam?.dispose();
    spillTex?.dispose();
    scanTex?.dispose();
  };

  return {
    root,
    mats: {
      arch,
      glass,
      light,
      ember,
      plan,
      tints,
      edges,
      ground,
      grid: gridMats,
      spill,
      scan: scan.material as THREE.MeshBasicMaterial,
      systems,
    },
    slab,
    planLayer,
    planStrokes,
    walls,
    windows,
    roof,
    land,
    structure,
    plumbing,
    electrical,
    electricalBits,
    hvac,
    hvacBits,
    fixtures,
    scan,
    emberLight,
    dispose,
  };
}
