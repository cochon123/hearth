/**
 * The test page: two scenes (today's 3D and the scene package's) drawn at the same camera, side by side, by plain three.js into two canvases. Bundled by `compare.ts` and inlined into
 * the HTML it hands to headless Chrome; it holds the data it draws. Not the app: no store, no React, no lights of the studio's. One hemisphere light and one sun, the same for both.
 */
import { AmbientLight, BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from "three";

interface Item { positions: number[]; normals: number[]; color: string; opacity?: number }
interface Data { today: Item[]; scene: Item[]; views: { dir: [number, number, number]; fov: number }[]; labels: [string, string] }

window.addEventListener("error", (e) => { document.body.innerHTML = `<pre style="color:#b00;font:14px monospace">${e.message}\n${e.error?.stack ?? ""}</pre>`; });
const data = (window as unknown as { DATA: Data }).DATA;
const W = 740, H = 520;

function box(items: Item[]): { c: Vector3; r: number } {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const it of items) for (let i = 0; i < it.positions.length; i += 3) {
    x0 = Math.min(x0, it.positions[i]!); x1 = Math.max(x1, it.positions[i]!);
    y0 = Math.min(y0, it.positions[i + 1]!); y1 = Math.max(y1, it.positions[i + 1]!);
    z0 = Math.min(z0, it.positions[i + 2]!); z1 = Math.max(z1, it.positions[i + 2]!);
  }
  const c = new Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return { c, r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
}

const all = [...data.today, ...data.scene];
const { c, r } = box(all);
const root = document.body;
root.style.cssText = "margin:0;background:#fff;font:13px Helvetica,Arial,sans-serif";
data.views.forEach((v, vi) => {
  const row = document.createElement("div");
  row.style.cssText = "display:flex";
  root.appendChild(row);
  (["today", "scene"] as const).forEach((which, k) => {
    const col = document.createElement("div");
    col.style.cssText = `width:${W}px;border-right:1px solid #ccc`;
    const h = document.createElement("div");
    h.style.cssText = "margin:5px 10px;font-weight:600";
    h.textContent = data.labels[k]!;
    if (vi === 0) col.appendChild(h);
    else h.remove();
    const canvas = document.createElement("canvas");
    col.appendChild(canvas);
    row.appendChild(col);
    const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(W, H, false);
    canvas.style.cssText = `width:${W}px;height:${H}px;display:block`;
    renderer.setClearColor(new Color("#eef1f4"));
    const scene = new Scene();
    scene.add(new HemisphereLight("#ffffff", "#9aa0a6", 1.5), new AmbientLight("#ffffff", 0.35));
    const sun = new DirectionalLight("#ffffff", 2.2);
    sun.position.set(c.x - r * 0.8, c.y + r * 2, c.z + r * 1.2);
    scene.add(sun);
    for (const it of data[which]) {
      const g = new BufferGeometry();
      g.setAttribute("position", new Float32BufferAttribute(it.positions, 3));
      g.setAttribute("normal", new Float32BufferAttribute(it.normals, 3));
      scene.add(new Mesh(g, new MeshStandardMaterial({ color: it.color, roughness: 0.85, metalness: 0.02, side: DoubleSide, transparent: it.opacity !== undefined, opacity: it.opacity ?? 1 })));
    }
    const cam = new PerspectiveCamera(v.fov, W / H, 0.1, 1000);
    const dir = new Vector3(...v.dir).normalize();
    const dist = r / Math.sin((v.fov * Math.PI) / 360) * 0.98;
    cam.position.copy(c).addScaledVector(dir, dist);
    cam.lookAt(c);
    renderer.render(scene, cam);
  });
});
(window as unknown as { DONE: boolean }).DONE = true;
document.title = "done";
