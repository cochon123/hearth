import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { FINISH_LOOK_IDS } from "../finishes";
import { PROP_LOOK_IDS, type LookId } from "../ids";
import { generateTexture, generateTextureChunked, GENERATOR_VERSION } from "./generators";
import { normalsFromHeight } from "./generators/fields";
import { fbm, noise2, texWorley } from "./generators/noise";
import { createMaterialLibrary, lookInfo, naturalColor, TEXTURE_RESOLUTION } from "./index";
import { materialTint } from "./materials";
import { readTextureCache, textureCacheKey, writeTextureCache } from "./cache";
import { textureRecipe } from "./recipes";

const looks: LookId[] = [...FINISH_LOOK_IDS, ...PROP_LOOK_IDS];
const renderer = { capabilities: { getMaxAnisotropy: () => 6 } } as THREE.WebGLRenderer;

describe("procedural textures", () => {
  it("covers every contract look with deterministic RGBA maps and sane ORM/normals", () => {
    for (const look of looks) {
      const data = generateTexture(look, 32), again = generateTexture(look, 32);
      expect(lookInfo(look).label).toBeTruthy();
      expect(naturalColor(look)).toMatch(/^#[\da-f]{6}$/i);
      expect(data.spanX).toBeGreaterThan(0); expect(data.spanY).toBeGreaterThan(0);
      for (const name of ["albedo", "normal", "orm"] as const) {
        expect(data[name].length).toBe(32 * 32 * 4);
        expect(data[name]).toEqual(again[name]);
      }
      // One expect per pixel made this the slowest test in the suite; report the first bad pixel instead.
      const metal = textureRecipe(look).metalness * 255;
      let bad = -1;
      for (let i = 0; i < data.normal.length && bad < 0; i += 4) {
        const x = data.normal[i]! / 127.5 - 1, y = data.normal[i+1]! / 127.5 - 1, z = data.normal[i+2]! / 127.5 - 1;
        if (Math.abs(Math.hypot(x,y,z) - 1) >= 0.05 || z < 0 || data.orm[i + 1]! < 1 || data.orm[i + 2] !== metal || data.orm[i + 3] !== 255) bad = i / 4;
      }
      expect(bad, `${look}: first pixel with a bad normal or ORM value`).toBe(-1);
    }
  });

  it("noise, fBm and Worley repeat at both domain boundaries", () => {
    for (const [x,y] of [[.12,.33],[3.9,2.7],[-.13,-.77]]) {
      expect(noise2(x!,y!,4,3,17)).toBeCloseTo(noise2(x!+4,y!+3,4,3,17), 10);
      expect(fbm(x!,y!,4,3,4,17)).toBeCloseTo(fbm(x!+4,y!+3,4,3,4,17), 10);
      const a=texWorley(x!,y!,1,2,8,6,17),b=texWorley(x!+1,y!+2,1,2,8,6,17);
      expect(a.id).toBe(b.id);expect(a.f1).toBeCloseTo(b.f1,10);expect(a.f2).toBeCloseTo(b.f2,10);
    }
  });

  it("first/last edge samples remain close across wrap, without a border stripe", () => {
    // Samples are at texel centres, not duplicate endpoints: allow one texel of
    // change, including deep cavities and lap shadows at intentional module joints.
    // Continuous paint/stone noise has a stricter comparison below.
    for (const look of looks) {
      const { albedo, normal, orm, size } = generateTexture(look, 128);
      for (const bytes of [albedo, normal, orm]) {
        let seam = 0;
        for(let k=0;k<size;k++) for(let c=0;c<3;c++) {
          seam += Math.abs(bytes[(k*size)*4+c]! - bytes[(k*size+size-1)*4+c]!);
          seam += Math.abs(bytes[k*4+c]! - bytes[((size-1)*size+k)*4+c]!);
        }
        expect(seam/(size*6), look).toBeLessThan(60);
        // A repeated module joint may be sharp, but the outer join should not
        // introduce a stripe stronger than the same pattern's interior joins.
        let interiorMax = 0;
        for (let j = 1; j < size; j++) {
          let horizontal = 0, vertical = 0;
          for (let k = 0; k < size; k++) for (let c = 0; c < 3; c++) {
            horizontal += Math.abs(bytes[(k*size+j)*4+c]! - bytes[(k*size+j-1)*4+c]!);
            vertical += Math.abs(bytes[(j*size+k)*4+c]! - bytes[((j-1)*size+k)*4+c]!);
          }
          interiorMax = Math.max(interiorMax, horizontal/(size*3), vertical/(size*3));
        }
        expect(seam/(size*6), `${look} border versus interior`).toBeLessThan(interiorMax + 6);
        if (["paint-matte", "plaster-lime", "microcement", "stone-quartz"].includes(look)) expect(seam/(size*6), look).toBeLessThan(5);
      }
    }
  });

  it("Sobel wraps neighbours and has the OpenGL green-channel convention", () => {
    const size=32, height=Float32Array.from({length:size*size},(_,i)=>.5+.3*Math.sin((Math.floor(i/size)+.5)/size*Math.PI*2));
    const normal=normalsFromHeight(height,size,1,1,.02);
    expect(normal[1]).toBeLessThan(128); // Rising +V height tilts toward -V.
    expect(Math.abs(normal[1]! - normal[((size-1)*size)*4+1]!)).toBeLessThanOrEqual(1);
  });

  it("yielding fallback produces the same bytes", async () => {
    expect(await generateTextureChunked("wood-oak",32)).toEqual(generateTexture("wood-oak",32));
  });

  it("paint albedo leaves a chosen colour essentially unchanged", () => {
    const { albedo } = generateTexture("paint-matte",64);
    for(let i=0;i<albedo.length;i+=4) expect(albedo[i]).toBeGreaterThanOrEqual(252);
    expect(materialTint({look:"paint-matte",color:"#529ce0"})).toEqual(new THREE.Color("#529ce0"));
    expect(materialTint({look:"wood-oak",color:naturalColor("wood-oak")})).toEqual(new THREE.Color("#ffffff"));
  });

});

describe("material lifecycle", () => {
  it("retires obsolete looks and tints without touching current or comparison resources", async () => {
    const library = createMaterialLibrary({ renderer, quality: "smooth" });
    const keys = [{ look: "paint-matte" as const, color: "#ffffff" }, { look: "paint-matte" as const, color: "#000000" }, { look: "wood-oak" as const }];
    await library.prepare(keys);
    const [current, oldTint, retired] = keys.map((key) => library.get(key) as THREE.MeshStandardMaterial);
    const currentMap = current!.map;
    const currentDispose = vi.spyOn(currentMap!, "dispose");
    const tintDispose = vi.spyOn(oldTint!, "dispose");
    const retiredDispose = vi.spyOn(retired!.map!, "dispose");
    library.retain([keys[0]!, keys[2]!]);
    expect(tintDispose).toHaveBeenCalledOnce();
    expect(currentDispose).not.toHaveBeenCalled();
    expect(retiredDispose).not.toHaveBeenCalled();
    expect(library.get(keys[0]!)).toBe(current);
    expect(library.get(keys[2]!)).toBe(retired);
    library.retain([keys[0]!]);
    expect(retiredDispose).not.toHaveBeenCalled();
    expect(current!.map).toBe(currentMap);
    expect(library.stats()).toMatchObject({ materials: 1, textures: 6 });
    // A recently retired look stays uploaded across A → B → C → A changes.
    await library.prepare([keys[2]!]);
    const warm = library.get(keys[2]!) as THREE.MeshStandardMaterial;
    expect(warm).not.toBe(retired);
    expect(warm.map).toBe(retired!.map);
    // Under continued editing, only two recent retired looks stay warm.
    const extras = [{ look: "grass" as const }, { look: "gravel" as const }, { look: "concrete-raw" as const }];
    await library.prepare(extras);
    extras.forEach((key) => library.get(key));
    library.retain([keys[0]!]);
    expect(retiredDispose).toHaveBeenCalledOnce();
    expect(library.stats()).toMatchObject({ materials: 1, textures: 9 });
    // An older evicted look still restores exactly the same pixels.
    const oldPixels = (retired!.map as THREE.DataTexture).image.data;
    await library.prepare([keys[2]!]);
    const restored = library.get(keys[2]!) as THREE.MeshStandardMaterial;
    expect(restored).not.toBe(retired);
    expect((restored.map as THREE.DataTexture).image.data).toEqual(oldPixels);
    expect(current!.map).toBe(currentMap);
    library.dispose(); library.dispose();
    expect(currentDispose).toHaveBeenCalledOnce();
  });

  it("keeps at most two retired looks warm on a low-memory computer, within its reserve", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 2, deviceMemory: 2 });
    const library = createMaterialLibrary({ renderer, quality: "beautiful" });
    try {
      const keys = [{ look: "paint-matte" as const }, { look: "wood-oak" as const }, { look: "gravel" as const }, { look: "tile-ceramic" as const }];
      await library.prepare(keys);
      keys.forEach((key) => library.get(key));
      const current = library.get(keys[0]!) as THREE.MeshStandardMaterial;
      const recent = library.get(keys[3]!) as THREE.MeshStandardMaterial;
      const recentMap = recent.map;
      library.retain([keys[0]!]);
      expect(library.stats().textures).toBe(9); // Active look + the two latest retired looks.
      expect(library.stats().textureBytes).toBeLessThanOrEqual(16 * 1024 * 1024);
      await library.prepare([keys[3]!]);
      expect((library.get(keys[3]!) as THREE.MeshStandardMaterial).map).toBe(recentMap);
      expect(library.get(keys[0]!)).toBe(current);
    } finally { library.dispose(); vi.unstubAllGlobals(); }
  }, 30000);

  it("preserves instances and shares correctly scaled maps across tints", async () => {
    const library=createMaterialLibrary({renderer,quality:"smooth"});
    const key={look:"tile-ceramic" as const,color:"#74b4d3"};
    const before=library.get(key) as THREE.MeshStandardMaterial;
    expect(before.map).toBeNull();
    const progress:number[]=[];
    await Promise.all([library.prepare([key,{look:key.look,color:"#bb8833"}],n=>progress.push(n)),library.prepare([key])]);
    const other=library.get({look:key.look,color:"#bb8833"}) as THREE.MeshStandardMaterial;
    expect(library.get(key)).toBe(before);expect(before.map).toBe(other.map);
    expect(before.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(before.normalMap!.colorSpace).toBe(THREE.NoColorSpace);expect(before.roughnessMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(before.map!.repeat.x).toBeCloseTo(1/.8);expect(before.map!.repeat).toEqual(before.normalMap!.repeat);
    expect(before.aoMap!.channel).toBe(0);expect(before.map!.anisotropy).toBe(4);
    expect(before.map!.generateMipmaps).toBe(true);expect(before.map!.flipY).toBe(false);
    expect(before.color).toEqual(new THREE.Color(key.color));
    const map=before.map;await library.prepare([key]);expect(before.map).toBe(map);
    expect(progress[0]).toBe(0);expect(progress.at(-1)).toBe(1);
    const dispose=vi.spyOn(map!,"dispose");library.dispose();library.dispose();expect(dispose).toHaveBeenCalledTimes(1);
    expect(()=>library.get(key)).toThrow();
  });

  it("all looks have stand-ins and the requested physical shader features", () => {
    const lib=createMaterialLibrary({renderer,quality:"beautiful"});
    for(const look of looks) expect(lib.get({look})).toBeInstanceOf(THREE.MeshStandardMaterial);
    // Glass blends over what is behind it; a transmission pass would draw the house twice.
    const glass=lib.get({look:"glass-window"});
    expect(glass).not.toBeInstanceOf(THREE.MeshPhysicalMaterial);expect(glass.transparent).toBe(true);expect(glass.depthWrite).toBe(false);
    expect(glass.blending).toBe(THREE.CustomBlending);expect((glass as THREE.MeshStandardMaterial).color.getHex()).toBe(0);
    expect((lib.get({look:"fabric-velvet"}) as THREE.MeshPhysicalMaterial).sheen).toBe(1);
    expect((lib.get({look:"tile-zellige"}) as THREE.MeshPhysicalMaterial).clearcoat).toBe(1);
    expect((lib.get({look:"mirror"}) as THREE.MeshStandardMaterial).metalness).toBe(1);
    expect((lib.get({look:"emissive-warm"}) as THREE.MeshStandardMaterial).emissiveIntensity).toBe(5);
    expect(TEXTURE_RESOLUTION).toEqual({smooth:256,beautiful:512});lib.dispose();
  });

  it("empty preparation completes and storage absence is harmless", async () => {
    const lib=createMaterialLibrary({renderer,quality:"smooth"});const progress=vi.fn();await lib.prepare([],progress);expect(progress).toHaveBeenLastCalledWith(1);lib.dispose();
    expect(await readTextureCache("paint-matte",32)).toBeUndefined();
    await expect(writeTextureCache(generateTexture("paint-matte",32))).resolves.toBeUndefined();
    expect(textureCacheKey("paint-matte",32)).toBe(`paint-matte:32:${GENERATOR_VERSION}`);
  });
});
