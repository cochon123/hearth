import {
  ClampToEdgeWrapping, Color, CubeUVReflectionMapping, DataTexture, DataUtils, DoubleSide, HalfFloatType, LinearFilter,
  LinearSRGBColorSpace, Material, Mesh, MeshStandardMaterial, Object3D, OrthographicCamera,
  PlaneGeometry, PMREMGenerator, RedFormat, RGBAFormat, Scene, ShaderChunk, ShaderMaterial, Texture,
  UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderTarget, type WebGLRenderer,
} from "three";
import type { ExploreQuality } from "../contracts";
import { LOOK } from "./look";
import type { ProbeRoom } from "./probe-rooms";
import { MAX_MASK_LEVELS, type IndoorMask } from "./indoor-mask";

/**
 * Light captured inside each room. The room the person stands in lights
 * every surface with what that room actually looks like: its sunlit floor,
 * its walls' colour, its lamps at night. Glossy floors and tiles reflect the
 * room itself, projected onto its box, instead of the open sky. Only
 * surfaces outside the house (see indoor-mask.ts) are lit by the open sky.
 */

const shared = {
  exploreProbeMin: { value: new Vector3() },
  exploreProbeMax: { value: new Vector3() },
  exploreProbePos: { value: new Vector3() },
  exploreProbeBox: { value: 0 },
  exploreSkyEnv: { value: null as Texture | null },
  exploreFogSky: { value: 0 },
  exploreSkyIntensity: { value: 1 },
  /** Indoor share of the sky's soft fill: a roof is overhead. */
  exploreIndoorFill: { value: 1 - LOOK.probe.fillCut },
  /** Indoor environment light: the room's capture at full strength, the sky only faintly. */
  exploreIndoorIbl: { value: LOOK.probe.ambient as number },
  exploreMask: { value: null as DataTexture | null },
  exploreMaskOrigin: { value: new Vector2() },
  exploreMaskSize: { value: new Vector2(1, 1) },
  /** Band rows over total rows, and one row over total rows. */
  exploreMaskBand: { value: new Vector2(1, 0) },
  exploreMaskLevels: { value: 0 },
  // Individual vectors use Three's uniform value cache. Float arrays would
  // upload unchanged storey bounds again for every material and draw pass.
  exploreLevelFloorA: { value: new Vector4() },
  exploreLevelFloorB: { value: new Vector4() },
  exploreLevelTopA: { value: new Vector4() },
  exploreLevelTopB: { value: new Vector4() },
  // The two live rooms (see ProbeField's slots), the tighter box first.
  exploreRoomEnvA: { value: null as Texture | null },
  exploreRoomMinA: { value: new Vector3() },
  exploreRoomMaxA: { value: new Vector3() },
  exploreRoomPosA: { value: new Vector3() },
  exploreRoomGainA: { value: new Vector3(1, 1, 1) },
  exploreRoomAmountA: { value: 0 },
  exploreRoomEnvB: { value: null as Texture | null },
  exploreRoomMinB: { value: new Vector3() },
  exploreRoomMaxB: { value: new Vector3() },
  exploreRoomPosB: { value: new Vector3() },
  exploreRoomGainB: { value: new Vector3(1, 1, 1) },
  exploreRoomAmountB: { value: 0 },
};

/** The rooms of the house being shown; null where nothing is indoors (single-object studies). */
export function setIndoorMask(mask: IndoorMask | null): void {
  shared.exploreMask.value?.dispose();
  shared.exploreMask.value = null;
  shared.exploreMaskLevels.value = 0;
  if (!mask) return;
  const texture = new DataTexture(mask.data, mask.width, mask.height, RedFormat, UnsignedByteType);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  shared.exploreMask.value = texture;
  shared.exploreMaskOrigin.value.set(...mask.origin);
  shared.exploreMaskSize.value.set(...mask.size);
  shared.exploreMaskBand.value.set(mask.band / mask.height, 1 / mask.height);
  shared.exploreMaskLevels.value = mask.floors.length;
  for (let i = 0; i < MAX_MASK_LEVELS; i++) {
    const floor = i < 4 ? shared.exploreLevelFloorA : shared.exploreLevelFloorB;
    const top = i < 4 ? shared.exploreLevelTopA : shared.exploreLevelTopB;
    floor.value.setComponent(i % 4, mask.floors[i] ?? 0);
    top.value.setComponent(i % 4, mask.tops[i] ?? 0);
  }
}

const BOX_PROJECTION = /* glsl */`
	vec3 exploreReflect = reflectVec;
	reflectVec = exploreBoxProject( vExploreWorld, reflectVec, roughness, exploreProbeMin, exploreProbeMax, exploreProbePos, exploreProbeBox );
`;

const FOG = /* glsl */`
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	vec3 exploreFog = fogColor;
	#ifdef ENVMAP_TYPE_CUBE_UV
		if ( exploreFogSky > 0.0 ) {
			// Distant land fades into the sky behind it, not into a flat band.
			vec3 toward = normalize( vExploreWorld - cameraPosition );
			toward.y = max( toward.y, 0.015 );
			exploreFog = mix( fogColor, textureCubeUV( exploreSkyEnv, normalize( toward ), 0.18 ).rgb, exploreFogSky );
		}
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, exploreFog, fogFactor );
#endif
`;

const RADIANCE_LINE = "reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );";
const PARS = /* glsl */`
uniform vec3 exploreProbeMin;
uniform vec3 exploreProbeMax;
uniform vec3 exploreProbePos;
uniform float exploreProbeBox;
uniform float exploreFogSky;
uniform sampler2D exploreSkyEnv;
uniform float exploreSkyIntensity;
uniform float exploreIndoorFill;
uniform float exploreIndoorIbl;
uniform sampler2D exploreMask;
uniform vec2 exploreMaskOrigin;
uniform vec2 exploreMaskSize;
uniform vec2 exploreMaskBand;
uniform int exploreMaskLevels;
uniform vec4 exploreLevelFloorA;
uniform vec4 exploreLevelFloorB;
uniform vec4 exploreLevelTopA;
uniform vec4 exploreLevelTopB;
${["A", "B"].map((slot) => `uniform sampler2D exploreRoomEnv${slot};
uniform vec3 exploreRoomMin${slot};
uniform vec3 exploreRoomMax${slot};
uniform vec3 exploreRoomPos${slot};
uniform vec3 exploreRoomGain${slot};
uniform float exploreRoomAmount${slot};`).join("\n")}
varying vec3 vExploreWorld;
float exploreIn = 0.0;
float exploreWA = 0.0;
float exploreWB = 0.0;

// Reflections land on the walls of the room's box instead of infinitely far away.
vec3 exploreBoxProject( vec3 p, vec3 r, float roughness, vec3 boxMin, vec3 boxMax, vec3 at, float amount ) {
	if ( amount <= 0.0 ) return r;
	vec3 inside = step( boxMin - 0.05, p ) * step( p, boxMax + 0.05 );
	if ( inside.x * inside.y * inside.z < 0.5 ) return r;
	vec3 safe = mix( vec3( 1e-4 ), r, step( 1e-4, abs( r ) ) );
	vec3 far = mix( boxMin, boxMax, step( 0.0, safe ) );
	vec3 t = ( far - p ) / safe;
	vec3 hit = p + r * min( min( t.x, t.y ), t.z );
	return normalize( mix( r, normalize( hit - at ), amount * ( 1.0 - roughness ) ) );
}

// Full inside the room's box, fading over a short margin so open-plan rooms meet without a seam.
float exploreRoomWeight( vec3 q, vec3 boxMin, vec3 boxMax, float amount ) {
	if ( amount <= 0.0 ) return 0.0;
	vec3 outside = max( max( boxMin - q, q - boxMax ), 0.0 );
	return amount * ( 1.0 - smoothstep( 0.0, ${LOOK.probe.roomSoftMeters.toFixed(3)}, length( outside ) ) );
}

// Sampled a hand's width in front of the surface: an outer wall face looks
// outside, the same wall's inner face looks into the room.
float exploreIndoor( vec3 p, vec3 n ) {
	vec3 q = p + n * 0.12;
	vec2 uv = ( q.xz - exploreMaskOrigin ) / exploreMaskSize;
	if ( uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0 ) return 0.0;
	int level = -1;
	for ( int i = 0; i < ${MAX_MASK_LEVELS}; i ++ ) {
		if ( i >= exploreMaskLevels ) break;
		int component = i % 4;
		float floorY = i < 4 ? exploreLevelFloorA[ component ] : exploreLevelFloorB[ component ];
		float topY = i < 4 ? exploreLevelTopA[ component ] : exploreLevelTopB[ component ];
		if ( q.y >= floorY - 0.05 && q.y <= topY ) level = i;
	}
	if ( level < 0 ) return 0.0;
	float band = exploreMaskBand.x + 2.0 * exploreMaskBand.y;
	return texture2D( exploreMask, vec2( uv.x, float( level ) * band + exploreMaskBand.y + uv.y * exploreMaskBand.x ) ).r;
}

// Which live room lights this surface. The tighter box wins where two overlap.
void exploreRoomWeights( vec3 p, vec3 n ) {
	vec3 q = p + n * 0.12;
	exploreWA = exploreRoomWeight( q, exploreRoomMinA, exploreRoomMaxA, exploreRoomAmountA );
	exploreWB = exploreRoomWeight( q, exploreRoomMinB, exploreRoomMaxB, exploreRoomAmountB ) * ( 1.0 - exploreWA );
}
`;

/** A surface inside a live room takes that room's own light; the rest share the light shown for the person's room. */
const ROOM_LIGHT = /* glsl */`
#ifdef ENVMAP_TYPE_CUBE_UV
vec3 exploreRooms( vec3 rest, vec3 dir, float roughness, bool reflected ) {
	if ( exploreWA + exploreWB <= 0.0 ) return rest;
	vec3 light = rest * ( 1.0 - exploreWA - exploreWB );
	if ( exploreWA > 0.0 ) {
		vec3 d = reflected ? exploreBoxProject( vExploreWorld, dir, roughness, exploreRoomMinA, exploreRoomMaxA, exploreRoomPosA, 1.0 ) : dir;
		light += textureCubeUV( exploreRoomEnvA, envMapRotation * d, roughness ).rgb * exploreRoomGainA * exploreWA;
	}
	if ( exploreWB > 0.0 ) {
		vec3 d = reflected ? exploreBoxProject( vExploreWorld, dir, roughness, exploreRoomMinB, exploreRoomMaxB, exploreRoomPosB, 1.0 ) : dir;
		light += textureCubeUV( exploreRoomEnvB, envMapRotation * d, roughness ).rgb * exploreRoomGainB * exploreWB;
	}
	return light;
}
#endif
`;
const IRRADIANCE_RETURN = "return PI * envMapColor.rgb * envMapIntensity;";
const RADIANCE_RETURN = "return envMapColor.rgb * envMapIntensity;";
const HEMI = "irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );";

function environmentChunk(): string {
  return ROOM_LIGHT + ShaderChunk.envmap_physical_pars_fragment
    .replace(IRRADIANCE_RETURN, "return PI * mix( textureCubeUV( exploreSkyEnv, envMapRotation * worldNormal, 1.0 ).rgb * exploreSkyIntensity, exploreRooms( envMapColor.rgb * envMapIntensity * exploreIndoorIbl, worldNormal, 1.0, false ), exploreIn );")
    .replace(RADIANCE_LINE, `${RADIANCE_LINE}\n${BOX_PROJECTION}`)
    .replace(RADIANCE_RETURN, "return mix( textureCubeUV( exploreSkyEnv, envMapRotation * reflectVec, roughness ).rgb * exploreSkyIntensity, exploreRooms( envMapColor.rgb * envMapIntensity * exploreIndoorIbl, exploreReflect, roughness, true ), exploreIn );");
}

/** Room reflections and sky-coloured fog for a house material; idempotent. */
export function applyProbeShader(material: Material): void {
  if (!(material instanceof MeshStandardMaterial) || material.userData.exploreProbe) return;
  material.userData.exploreProbe = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vExploreWorld;")
      .replace("#include <fog_vertex>", "#include <fog_vertex>\nvExploreWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${PARS}`)
      .replace("#include <envmap_physical_pars_fragment>", environmentChunk())
      .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nvec3 exploreNormal = normalize( transformDirectionByInverseViewMatrix( normal, viewMatrix ) );\nexploreIn = exploreIndoor( vExploreWorld, exploreNormal );\nexploreRoomWeights( vExploreWorld, exploreNormal );")
      .replace("#include <lights_fragment_begin>", ShaderChunk.lights_fragment_begin.replace(HEMI, HEMI.replace(";", " * mix( 1.0, exploreIndoorFill, exploreIn );")))
      .replace("#include <fog_fragment>", FOG);
  };
  material.customProgramCacheKey = () => "explore-probe-4";
}

const BLEND_VERTEX = "void main() { gl_Position = vec4( position.xy * 2.0, 0.0, 1.0 ); }";
const BLEND_FRAGMENT = `
uniform sampler2D from; uniform sampler2D to; uniform float t;
uniform vec3 fromGain; uniform vec3 toGain;
void main() {
	ivec2 p = ivec2( gl_FragCoord.xy );
	vec4 a = texelFetch( from, p, 0 );
	vec4 b = texelFetch( to, p, 0 );
	gl_FragColor = mix( vec4( a.rgb * fromGain, a.a ), vec4( b.rgb * toGain, b.a ), t );
}
`;

const METER_FRAGMENT = /* glsl */`
uniform sampler2D envMap;
#include <cube_uv_reflection_fragment>
void main() {
	vec3 sum = vec3( 0.0 );
	for ( int i = 0; i < 14; i ++ ) {
		vec3 d = i < 6 ? vec3( i == 0 ? 1.0 : i == 1 ? -1.0 : 0.0, i == 2 ? 1.0 : i == 3 ? -1.0 : 0.0, i == 4 ? 1.0 : i == 5 ? -1.0 : 0.0 )
			: vec3( ( i - 6 ) / 4 == 0 ? 1.0 : -1.0, mod( float( i - 6 ), 4.0 ) < 2.0 ? 1.0 : -1.0, mod( float( i - 6 ), 2.0 ) < 1.0 ? 1.0 : -1.0 );
		sum += textureCubeUV( envMap, normalize( d ), 1.0 ).rgb;
	}
	gl_FragColor = vec4( sum / 14.0, 1.0 );
}
`;

type Rgb = [number, number, number];
interface RoomProbe { room: ProbeRoom; target: WebGLRenderTarget | null; fresh: boolean; luminance: number; color: Rgb }
/** A room whose capture lights its own surfaces directly, wherever the person stands. */
interface RoomSlot { id: string | null; amount: number }
export interface SkyCapture { scene: Scene; intensity: number; daylight: number }

export function probeSize(quality: ExploreQuality): number {
  return LOOK.probe.size[quality];
}

/** Owns the scene environment: the sky outside, a captured room inside, blended as the person moves. */
export class ProbeField {
  /** 0 outside, 1 once fully inside a captured room. */
  indoor = 0;
  /** Scene environment intensity for this frame. */
  intensity = 1;
  /** Exposure correction for the room in view, in stops: bright white rooms come down, dim ones open up. */
  stops = 0;
  /** Colour gains that partly neutralise the room's light, like a camera's white balance. */
  readonly balance: Rgb = [1, 1, 1];
  private readonly pmrem: PMREMGenerator;
  private sky: WebGLRenderTarget | null = null;
  private skyIntensity = 1;
  private readonly rooms = new Map<string, RoomProbe>();
  private readonly blend: [WebGLRenderTarget, WebGLRenderTarget];
  private current = 0;
  private from: Texture | null = null;
  private to: Texture | null = null;
  private t = 1;
  private fromIntensity = 1;
  private toIntensity = 1;
  private fromIndoor = 0;
  private toIndoor = 0;
  private fromStops = 0;
  private toStops = 0;
  private fromBalance: Rgb = [1, 1, 1];
  private toBalance: Rgb = [1, 1, 1];
  private readonly meter: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly meterTarget = new WebGLRenderTarget(1, 1, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: false });
  private readonly meterPixel = new Uint16Array(4);
  private focusId: string | null = null;
  private shownId: string | null | undefined = undefined;
  private notBefore = 0;
  private captured = true;
  private readonly quad: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly hidden: Object3D[] = [];
  private readonly boxes: RoomBox[] = [];
  private readonly toGain = new Vector3(1, 1, 1);
  private readonly boxFromMin = new Vector3();
  private readonly boxFromMax = new Vector3();
  private readonly boxFromPos = new Vector3();
  private readonly boxToMin = new Vector3();
  private readonly boxToMax = new Vector3();
  private readonly boxToPos = new Vector3();
  private boxLive = false;
  /** Luminance of the first room shown, so later rooms match it instead of stepping. */
  private referenceLuminance = 0;
  private readonly slots: [RoomSlot, RoomSlot] = [{ id: null, amount: 0 }, { id: null, amount: 0 }];
  private neighborId: string | null = null;
  private at: [number, number, number] | null = null;

  constructor(private readonly renderer: WebGLRenderer, readonly size: number) {
    this.pmrem = new PMREMGenerator(renderer);
    // Every capture comes out the same size, so blending is a straight texel mix.
    const cube = 2 ** Math.floor(Math.log2(size));
    const width = 3 * Math.max(cube, 16 * 7), height = 4 * cube;
    const make = () => {
      const target = new WebGLRenderTarget(width, height, { type: HalfFloatType, format: RGBAFormat, colorSpace: LinearSRGBColorSpace, depthBuffer: false, generateMipmaps: false, magFilter: LinearFilter, minFilter: LinearFilter });
      target.texture.mapping = CubeUVReflectionMapping;
      target.texture.name = "Explore light";
      return target;
    };
    this.blend = [make(), make()];
    this.quad = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({ uniforms: { from: { value: null }, to: { value: null }, t: { value: 0 }, fromGain: { value: new Vector3(1, 1, 1) }, toGain: { value: this.toGain } }, vertexShader: BLEND_VERTEX, fragmentShader: BLEND_FRAGMENT, depthTest: false, depthWrite: false }));
    this.quad.frustumCulled = false;
    this.meter = new Mesh(this.quad.geometry, new ShaderMaterial({
      uniforms: { envMap: { value: null } }, vertexShader: BLEND_VERTEX, fragmentShader: METER_FRAGMENT, depthTest: false, depthWrite: false,
      defines: { ENVMAP_TYPE_CUBE_UV: "", CUBEUV_TEXEL_WIDTH: (1 / width).toFixed(10), CUBEUV_TEXEL_HEIGHT: (1 / height).toFixed(10), CUBEUV_MAX_MIP: `${Math.log2(cube)}.0` },
    }));
    this.meter.frustumCulled = false;
  }

  /** What every house material samples. Stable for the life of the field. */
  get texture(): Texture { return this.blend[this.current]!.texture; }

  /** Re-render the open-sky light; room captures are now out of date. */
  setSky({ scene, intensity, daylight }: SkyCapture): void {
    this.sky?.dispose();
    this.sky = this.pmrem.fromScene(scene, 0, 0.1, 1000, { size: this.size });
    this.skyIntensity = intensity;
    shared.exploreSkyEnv.value = this.sky.texture;
    shared.exploreSkyIntensity.value = intensity;
    shared.exploreFogSky.value = Math.min(1, Math.max(0, (daylight - 0.04) / 0.16));
    this.stale(LOOK.probe.settleMs);
    this.retarget(true);
  }

  /** The house changed (paint, furniture, lamps). Keep showing the old light until the new capture is ready. */
  stale(delayMs: number = LOOK.probe.rebuildMs): void {
    for (const probe of this.rooms.values()) probe.fresh = false;
    this.notBefore = Math.max(this.notBefore, performance.now() + delayMs);
  }

  setRooms(rooms: readonly ProbeRoom[]): void {
    // Without captured rooms (the lightest quality) indoor surfaces keep most of the sky's soft light.
    this.captured = rooms.length > 0;
    shared.exploreIndoorFill.value = this.captured ? 1 - LOOK.probe.fillCut : LOOK.probe.uncaptured.fill;
    this.draw();
    const keep = new Set(rooms.map((room) => room.id));
    for (const [id, probe] of this.rooms) if (!keep.has(id)) { probe.target?.dispose(); this.rooms.delete(id); }
    for (const room of rooms) {
      const existing = this.rooms.get(room.id);
      if (existing) { existing.room = room; existing.fresh = false; } else this.rooms.set(room.id, { room, target: null, fresh: false, luminance: 0, color: [0, 0, 0] });
    }
    if (this.focusId && !this.rooms.has(this.focusId)) this.focus(null);
    this.boxes.length = 0;
    for (const probe of this.rooms.values()) this.boxes.push({ id: probe.room.id, min: probe.room.min, max: probe.room.max });
    this.updateSlots(0);
  }

  /**
   * Light the house with this room's capture (null: the open sky).
   * A missing room while the camera is still in the doorway keeps the room
   * just left, so the wall gap cannot swap in the open sky.
   */
  focus(roomId: string | null, at?: readonly [number, number, number] | null): void {
    this.at = at ? [at[0], at[1], at[2]] : null;
    const id = resolveFocusRoom(roomId, at ?? null, this.boxes, this.focusId, LOOK.probe.holdMeters);
    if (id === this.focusId) return;
    this.focusId = id;
    // An uncaptured room keeps the light already showing until its capture exists.
    // Falling through to the sky here is the doorway flash.
    const probe = id ? this.rooms.get(id) : undefined;
    if (probe && !probe.target) return;
    this.retarget(false);
  }

  /** Capture one out-of-date room, the focused one first. Returns true while others remain. */
  captureNext(scene: Scene): boolean {
    if (!this.sky) return false;
    const waiting = [...this.rooms.values()].filter((probe) => !probe.fresh);
    const live = this.liveRooms();
    const next = waiting.find((probe) => probe.room.id === this.focusId) ?? waiting.find((probe) => probe.target === null) ?? waiting.find((probe) => live.includes(probe.room.id)) ?? waiting[0];
    if (!next) return false;
    const first = next.target === null;
    this.capture(scene, next.room.id);
    if (next.room.id === this.focusId) this.retarget(true);
    else if (first) this.retarget(false);
    return waiting.length > 1;
  }

  /** The room whose light is shown (null: the open sky). */
  get focusedRoomId(): string | null { return this.focusId; }

  /** Capture this room now if its light is missing or out of date (a picture is about to be taken there). */
  refresh(roomId: string | null, scene: Scene): void {
    if (!this.sky) return;
    const probe = roomId ? this.rooms.get(roomId) : undefined;
    if (probe && !probe.fresh) {
      this.capture(scene, probe.room.id);
      if (probe.room.id === this.focusId) this.retarget(true);
    }
    // The room next door shows through the doorway in the picture too.
    for (const id of this.liveRooms()) if (this.rooms.get(id)?.fresh === false) this.capture(scene, id);
  }

  /** How many rooms are captured and up to date, as a share of all of them (1 with none). */
  capturedShare(): number {
    if (!this.rooms.size) return 1;
    let fresh = 0;
    for (const probe of this.rooms.values()) if (probe.fresh) fresh += 1;
    return fresh / this.rooms.size;
  }

  /** Show the current target at once, without a blend (entering the walkthrough). */
  settle(): void {
    this.retarget(true);
    this.t = 1;
    this.draw();
    this.updateSlots(Infinity);
  }

  /** At most one capture per frame. Returns true while more frames are needed. */
  tick(dt: number, scene: Scene): boolean {
    let busy = false;
    // Rooms not in use refresh when the person walks near them.
    const live = this.liveRooms();
    if (this.sky && [...this.rooms.values()].some((probe) => !probe.fresh && (probe.room.id === this.focusId || probe.target === null || live.includes(probe.room.id)))) {
      if (performance.now() >= this.notBefore) this.captureNext(scene);
      busy = true;
    }
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / LOOK.probe.blendSeconds);
      this.draw();
      busy = true;
    }
    if (this.updateSlots(dt)) busy = true;
    return busy;
  }

  apply(scene: Scene): void {
    if (scene.environment !== this.texture) scene.environment = this.texture;
  }

  dispose(): void {
    for (const probe of this.rooms.values()) probe.target?.dispose();
    this.rooms.clear();
    this.sky?.dispose(); this.sky = null;
    if (shared.exploreSkyEnv.value) shared.exploreSkyEnv.value = null;
    for (const slot of this.slots) { slot.id = null; slot.amount = 0; }
    this.writeSlots();
    for (const target of this.blend) target.dispose();
    this.quad.geometry.dispose(); this.quad.material.dispose();
    this.meter.material.dispose(); this.meterTarget.dispose();
    this.pmrem.dispose();
  }

  private capture(scene: Scene, id: string): void {
    const probe = this.rooms.get(id);
    if (!probe || !this.sky) return;
    const started = performance.now();
    // The first pass is lit by the sky alone, so a capture never depends on
    // what was shown before. Each later pass lights the room with the one
    // before it: one more bounce off the walls, as white rooms really get.
    const environment = scene.environment, intensity = scene.environmentIntensity;
    const box = shared.exploreProbeBox.value, indoorIbl = shared.exploreIndoorIbl.value;
    const amountA = shared.exploreRoomAmountA.value, amountB = shared.exploreRoomAmountB.value;
    shared.exploreProbeBox.value = 0;
    shared.exploreRoomAmountA.value = 0; shared.exploreRoomAmountB.value = 0;
    scene.traverseVisible((object) => { if ((object as { isReflector?: boolean }).isReflector || object.userData.exploreNoProbe) this.hidden.push(object); });
    for (const object of this.hidden) object.visible = false;
    const [x, y, z] = probe.room.position;
    let target: WebGLRenderTarget | null = null;
    for (let pass = 0; pass < Math.max(1, LOOK.probe.bounces); pass++) {
      scene.environment = target?.texture ?? this.sky.texture;
      scene.environmentIntensity = target ? LOOK.probe.intensity : this.skyIntensity;
      shared.exploreIndoorIbl.value = target ? 1 : LOOK.probe.ambient;
      const next = this.pmrem.fromScene(scene, 0, LOOK.probe.near, LOOK.probe.far, { size: this.size, position: new Vector3(x, y, z) });
      target?.dispose();
      target = next;
    }
    for (const object of this.hidden) object.visible = true;
    this.hidden.length = 0;
    shared.exploreProbeBox.value = box; shared.exploreIndoorIbl.value = indoorIbl;
    shared.exploreRoomAmountA.value = amountA; shared.exploreRoomAmountB.value = amountB;
    scene.environment = environment; scene.environmentIntensity = intensity;
    if (this.to === probe.target?.texture) this.to = target!.texture;
    if (this.from === probe.target?.texture) this.from = target!.texture;
    probe.target?.dispose();
    probe.target = target!;
    probe.color = this.measure(target!.texture);
    probe.luminance = luminance(probe.color);
    probe.fresh = true;
    // Development only: lets a bench see which captures land inside a walk.
    if (process.env.NODE_ENV !== "production") (globalThis as { __probeCaptures?: { id: string; ms: number }[] }).__probeCaptures?.push({ id, ms: Math.round((performance.now() - started) * 10) / 10 });
    // The old capture is gone; a live room shows its new one at once.
    this.writeSlots();
  }

  /** The person's room and the nearest other captured room, both lit by their own captures. */
  private liveRooms(): string[] {
    const focused = this.focusId ? this.rooms.get(this.focusId) : undefined;
    if (!focused?.target) { this.neighborId = null; return []; }
    const candidates = this.boxes.filter((box) => this.rooms.get(box.id)?.target);
    this.neighborId = pickNeighborRoom(this.at, candidates, focused.room.id, this.neighborId, LOOK.probe.slotReach, LOOK.probe.slotHysteresis);
    return this.neighborId ? [focused.room.id, this.neighborId] : [focused.room.id];
  }

  /**
   * Bring live rooms in and let the others go, one fade each. Infinity snaps
   * (a picture). Returns true while a fade is still running.
   */
  private updateSlots(dt: number): boolean {
    const live = this.liveRooms();
    const step = dt / LOOK.probe.slotSeconds;
    let moving = false;
    for (const slot of this.slots) {
      if (slot.id !== null && !this.rooms.get(slot.id)?.target) { slot.id = null; slot.amount = 0; }
      const wanted = slot.id !== null && live.includes(slot.id) ? 1 : 0;
      if (slot.amount !== wanted) slot.amount = wanted > slot.amount ? Math.min(1, slot.amount + step) : Math.max(0, slot.amount - step);
      if (slot.amount !== wanted) moving = true;
      if (!wanted && slot.amount === 0) slot.id = null;
    }
    for (const id of live) {
      if (this.slots.some((slot) => slot.id === id)) continue;
      const free = this.slots.find((slot) => slot.id === null);
      if (!free) { moving = true; continue; }
      free.id = id;
      free.amount = Math.min(1, step);
      if (free.amount < 1) moving = true;
    }
    this.writeSlots();
    return moving;
  }

  private writeSlots(): void {
    const active = this.slots
      .map((slot) => ({ slot, probe: slot.id ? this.rooms.get(slot.id) : undefined }))
      .filter((entry): entry is { slot: RoomSlot; probe: RoomProbe & { target: WebGLRenderTarget } } => !!entry.probe?.target && entry.slot.amount > 0)
      .sort((a, b) => roomVolume(a.probe.room) - roomVolume(b.probe.room));
    const write = (entry: (typeof active)[number] | undefined, env: { value: Texture | null }, min: { value: Vector3 }, max: { value: Vector3 }, pos: { value: Vector3 }, gain: { value: Vector3 }, amount: { value: number }) => {
      if (!entry) { env.value = null; amount.value = 0; return; }
      const { room } = entry.probe;
      env.value = entry.probe.target.texture;
      min.value.set(...room.min); max.value.set(...room.max); pos.value.set(...room.position);
      const [r, g, b] = probeDisplayGain(entry.probe.color, this.referenceLuminance);
      gain.value.set(r, g, b).multiplyScalar(LOOK.probe.intensity);
      // Rooms light themselves only once the person is indoors; outside, the sky does.
      amount.value = entry.slot.amount * this.indoor;
    };
    write(active[0], shared.exploreRoomEnvA, shared.exploreRoomMinA, shared.exploreRoomMaxA, shared.exploreRoomPosA, shared.exploreRoomGainA, shared.exploreRoomAmountA);
    write(active[1], shared.exploreRoomEnvB, shared.exploreRoomMinB, shared.exploreRoomMaxB, shared.exploreRoomPosB, shared.exploreRoomGainB, shared.exploreRoomAmountB);
  }

  /** Average light reaching the probe; one pixel read back per capture. */
  private measure(texture: Texture): Rgb {
    this.meter.material.uniforms.envMap!.value = texture;
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.meterTarget);
    this.renderer.render(this.meter, this.quadCamera);
    this.renderer.readRenderTargetPixels(this.meterTarget, 0, 0, 1, 1, this.meterPixel);
    this.renderer.setRenderTarget(previous);
    const [r, g, b] = [...this.meterPixel.subarray(0, 3)].map((half) => { const value = DataUtils.fromHalfFloat(half); return Number.isFinite(value) ? value : 0; });
    return [r!, g!, b!];
  }

  /** Blend from what is shown now toward the focused capture (or the sky). */
  private retarget(force: boolean): void {
    const probe = this.focusId ? this.rooms.get(this.focusId) : undefined;
    const shown = probe?.target ? this.focusId : null;
    if (!force && shown === this.shownId) return;
    const texture = probe?.target?.texture ?? this.sky?.texture;
    if (!texture) return;
    this.shownId = shown;
    const first = this.from === null && this.to === null;
    this.from = this.texture;
    this.fromIntensity = this.mixed(this.fromIntensity, this.toIntensity);
    this.fromIndoor = this.indoor;
    this.fromStops = this.stops;
    this.fromBalance = [...this.balance];
    this.current = 1 - this.current;
    this.to = texture;
    this.toIntensity = shown ? LOOK.probe.intensity : this.skyIntensity;
    this.toIndoor = shown ? 1 : 0;
    // The first room shown sets the brightness every later room is matched to.
    if (shown && probe!.luminance > 0 && !(this.referenceLuminance > 0)) this.referenceLuminance = probe!.luminance;
    this.toStops = shown ? roomExposureStops(probe!.luminance, this.referenceLuminance) : 0;
    this.toBalance = [1, 1, 1];
    const gain: Rgb = shown ? probeDisplayGain(probe!.color, this.referenceLuminance) : [1, 1, 1];
    this.toGain.set(gain[0], gain[1], gain[2]);
    this.boxFromMin.copy(shared.exploreProbeMin.value);
    this.boxFromMax.copy(shared.exploreProbeMax.value);
    this.boxFromPos.copy(shared.exploreProbePos.value);
    if (shown) {
      const { min, max, position } = probe!.room;
      this.boxToMin.set(...min); this.boxToMax.set(...max); this.boxToPos.set(...position);
      if (first || !this.boxLive) {
        this.boxFromMin.copy(this.boxToMin); this.boxFromMax.copy(this.boxToMax); this.boxFromPos.copy(this.boxToPos);
        this.boxLive = true;
      }
    }
    this.t = first ? 1 : 0;
    this.draw();
  }

  private mixed(a: number, b: number): number { return a + (b - a) * ease(this.t); }

  private draw(): void {
    if (!this.to) return;
    const k = ease(this.t);
    const material = this.quad.material;
    material.uniforms.from!.value = this.from ?? this.to;
    material.uniforms.to!.value = this.to;
    material.uniforms.t!.value = this.from ? k : 1;
    (material.uniforms.toGain!.value as Vector3).copy(this.toGain);
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.blend[this.current]!);
    this.renderer.render(this.quad, this.quadCamera);
    this.renderer.setRenderTarget(previous);
    this.indoor = this.fromIndoor + (this.toIndoor - this.fromIndoor) * k;
    shared.exploreIndoorIbl.value = this.captured ? LOOK.probe.ambient + (1 - LOOK.probe.ambient) * this.indoor : LOOK.probe.uncaptured.ibl;
    // Stay projected while walking from one room into the next; fade only when leaving the house.
    shared.exploreProbeBox.value = probeBoxAmount(this.fromIndoor, this.toIndoor, this.t);
    if (this.boxLive) {
      shared.exploreProbeMin.value.lerpVectors(this.boxFromMin, this.boxToMin, k);
      shared.exploreProbeMax.value.lerpVectors(this.boxFromMax, this.boxToMax, k);
      shared.exploreProbePos.value.lerpVectors(this.boxFromPos, this.boxToPos, k);
    }
    this.intensity = this.fromIntensity + (this.toIntensity - this.fromIntensity) * k;
    this.stops = this.fromStops + (this.toStops - this.fromStops) * k;
    for (let i = 0; i < 3; i++) this.balance[i] = this.fromBalance[i]! + (this.toBalance[i]! - this.fromBalance[i]!) * k;
  }

}

function ease(t: number): number { return t * t * (3 - 2 * t); }

function luminance([r, g, b]: Rgb): number { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

/** Box-projection amount. Indoor to indoor stays on; it fades only when a side is the sky. */
export function probeBoxAmount(fromIndoor: number, toIndoor: number, t: number): number {
  return fromIndoor + (toIndoor - fromIndoor) * ease(Math.min(1, Math.max(0, t)));
}

export interface RoomBox {
  id: string;
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

function containsRoom(box: RoomBox, at: readonly [number, number, number], pad: number): boolean {
  const [x, y, z] = at;
  return x >= box.min[0] - pad && x <= box.max[0] + pad
    && z >= box.min[2] - pad && z <= box.max[2] + pad
    && y >= box.min[1] - 0.35 && y <= box.max[1] + 0.35;
}

/** Distance from the eye to a room's box, metres; storeys count four times over so the room overhead rarely wins. */
function boxDistance(box: RoomBox, at: readonly [number, number, number]): number {
  const [x, y, z] = at;
  const dx = Math.max(box.min[0] - x, 0, x - box.max[0]);
  const dy = Math.max(box.min[1] - y, 0, y - box.max[1]) * 4;
  const dz = Math.max(box.min[2] - z, 0, z - box.max[2]);
  return Math.hypot(dx, dy, dz);
}

/**
 * The room besides the person's own that lights itself: the nearest one in
 * reach. The one already live stays until another is clearly closer, so a
 * spot between two doorways cannot flip back and forth.
 */
export function pickNeighborRoom(
  at: readonly [number, number, number] | null,
  rooms: readonly RoomBox[],
  exclude: string | null,
  held: string | null,
  reach: number,
  hysteresis: number,
): string | null {
  if (!at) return null;
  let best: string | null = null;
  let bestDistance = Infinity;
  let heldDistance = Infinity;
  for (const room of rooms) {
    if (room.id === exclude) continue;
    const distance = boxDistance(room, at);
    if (room.id === held) heldDistance = distance;
    if (distance < bestDistance) { best = room.id; bestDistance = distance; }
  }
  if (held !== null && heldDistance <= reach && heldDistance <= bestDistance + hysteresis) return held;
  return bestDistance <= reach ? best : null;
}

function roomVolume(box: Pick<RoomBox, "min" | "max">): number {
  return Math.max(0, box.max[0] - box.min[0]) * Math.max(0, box.max[1] - box.min[1]) * Math.max(0, box.max[2] - box.min[2]);
}

/**
 * Which capture to show. An explicit room wins. Otherwise the room under the
 * camera, or the one just left while the camera is still in its doorway.
 * Far from every room, the open sky.
 */
export function resolveFocusRoom(
  requested: string | null,
  at: readonly [number, number, number] | null,
  rooms: readonly RoomBox[],
  held: string | null,
  holdMeters: number,
): string | null {
  if (requested && rooms.some((room) => room.id === requested)) return requested;
  if (!at) return null;
  let best: RoomBox | null = null;
  let bestVolume = Infinity;
  for (const room of rooms) {
    if (!containsRoom(room, at, 0)) continue;
    const volume = roomVolume(room);
    if (volume < bestVolume) { best = room; bestVolume = volume; }
  }
  if (best) return best.id;
  const previous = held ? rooms.find((room) => room.id === held) : undefined;
  if (previous && containsRoom(previous, at, holdMeters)) return previous.id;
  return null;
}

/** Gains that pull a colour part way to neutral, keeping its brightness. */
export function neutralGain(color: Rgb, spec: { strength: number; min: number; max: number }): Rgb {
  const level = luminance(color);
  if (!(level > 0) || !Number.isFinite(level)) return [1, 1, 1];
  const gains = color.map((channel) => Math.min(spec.max, Math.max(spec.min, (level / Math.max(channel, 1e-6)) ** spec.strength))) as Rgb;
  const scale = luminance(gains);
  if (!(scale > 0)) return [1, 1, 1];
  return gains.map((gain) => gain / scale) as Rgb;
}

/** Scale that brings a capture's brightness in line with the room already showing. The first room is unchanged. */
export function roomBrightness(level: number, reference: number): number {
  if (!(level > 0) || !(reference > 0) || !Number.isFinite(level) || !Number.isFinite(reference)) return 1;
  const ratio = reference / level;
  const limit = 2 ** LOOK.probe.gainStops;
  return Math.min(limit, Math.max(1 / limit, ratio));
}

/**
 * Neutralise a capture's cast and match its brightness to `referenceLuminance`.
 * Pass 0 for the first room so its real brightness stays and becomes the reference.
 */
export function probeDisplayGain(color: Rgb, referenceLuminance = 0): Rgb {
  const level = luminance(color);
  if (!(level > 0) || !Number.isFinite(level)) return [1, 1, 1];
  const brightness = roomBrightness(level, referenceLuminance);
  const neutral = neutralGain(color, LOOK.probe.neutral);
  return neutral.map((channel) => channel * brightness) as Rgb;
}

/** Partial adaptation toward a mid-grey room, like an eye rather than a light meter. */
export function meterStops(luminanceValue: number): number {
  const { key, strength, min, max } = LOOK.exposure.meter;
  if (!(luminanceValue > 0)) return LOOK.exposure.indoorStops;
  return Math.min(max, Math.max(min, Math.log2(key / luminanceValue) * strength));
}

/**
 * Exposure for a room, the same however the person got there. Every room's
 * light is already matched to the first room's (see `probeDisplayGain`), so
 * the eye stays where that room set it; only what the match could not take
 * up (a dark store room) moves it, and only a little.
 */
export function roomExposureStops(level: number, reference: number): number {
  if (!(level > 0) || !Number.isFinite(level)) return meterStops(reference);
  const base = meterStops(reference > 0 ? reference : level);
  const gap = meterStops(level * roomBrightness(level, reference)) - base;
  if (Math.abs(gap) <= LOOK.exposure.roomDeadbandStops) return base;
  return base + Math.sign(gap) * Math.min(Math.abs(gap) * LOOK.exposure.residual, LOOK.exposure.gentleStops);
}

/**
 * Move exposure toward a target. A gap inside the dead-band is left alone.
 * Larger gaps ease in and settle on the edge of that band.
 */
export function adaptExposure(current: number, target: number, dt: number): number {
  if (!(current > 0) || !Number.isFinite(current)) return target > 0 && Number.isFinite(target) ? target : current;
  if (!(target > 0) || !Number.isFinite(target) || !(dt > 0)) return current;
  const gap = Math.log2(target) - Math.log2(current);
  const dead = LOOK.exposure.deadbandStops;
  if (Math.abs(gap) <= dead) return current;
  const settle = 2 ** (Math.log2(target) - Math.sign(gap) * dead);
  return current + (settle - current) * (1 - Math.exp(-LOOK.exposure.adaptLambda * dt));
}

/** The open-sky scene captured for outdoor light: the sky dome plus a soft overhead and ground fill. */
export function createSkyScene(): { scene: Scene; top: Mesh; ground: Mesh; dispose(): void } {
  const scene = new Scene();
  const plane = new PlaneGeometry(1, 1);
  const fill = (y: number, rotation: number, scale: number) => {
    const mesh = new Mesh(plane, new ShaderMaterial({ uniforms: { color: { value: new Color() } }, vertexShader: "void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }", fragmentShader: "uniform vec3 color; void main() { gl_FragColor = vec4( color, 1.0 ); }", side: DoubleSide }));
    mesh.position.set(0, y, 0); mesh.rotation.x = rotation; mesh.scale.setScalar(scale);
    scene.add(mesh);
    return mesh;
  };
  const top = fill(15, Math.PI / 2, 35), ground = fill(-5, -Math.PI / 2, 30);
  return { scene, top, ground, dispose() { plane.dispose(); (top.material as Material).dispose(); (ground.material as Material).dispose(); } };
}
