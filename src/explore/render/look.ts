import { ENTRY_TARGETS } from "@hearth/look";
import type { ExploreQuality } from "../contracts";

/**
 * Every number that decides how the walkthrough looks and moves.
 * Tune here; the rest of the renderer only reads these.
 */

export const LOOK = {
  /** Default latitude for the sun when the house has no survey. */
  latitudeDeg: 45,
  /** A late-spring sun so dusk lands near half past seven. */
  declinationDeg: 20,

  exposure: {
    /** Stops added on top of the person's exposure preference. */
    baseStops: -0.65,
    /** Extra stops once the camera is inside a room, when its light has not been measured. */
    indoorStops: 0.7,
    /** After dark a room lit by lamps is not opened up to look like day: whites stay shaded rather than washing to cream. */
    nightRoomTrim: 1.8,
    /** Outdoors after dark the eye opens up, so moonlit gardens and lit windows read. */
    nightStops: 0.9,
    /** Rooms with captured light expose for how bright they really are (see `meterStops`). */
    meter: { key: 0.5, strength: 0.85, min: -2.8, max: 2.6 },
    /**
     * Every room's light is matched to the first room's (see `probeDisplayGain`).
     * The eye ignores what is left of a room's difference below `roomDeadbandStops`
     * and never opens or closes more than `gentleStops` for it (see `roomExposureStops`).
     */
    roomDeadbandStops: 0.18,
    gentleStops: 0.35,
    /** Share of a room's real stop-difference the eye may still follow. */
    residual: 0.12,
    /** Once the target is this close, the eye stays put so it does not hunt. */
    deadbandStops: 0.08,
    /** How fast the eye adapts. Several seconds to settle, so a doorway cannot pulse. */
    adaptLambda: 0.75,
  },

  dpr: {
    smooth: 1,
    beautiful: 1.5,
    /**
     * The resolution is chosen once, as the visit opens (see resolution.ts) and
     * then held. A GPU is asked for a frame under 8 ms, which leaves room for a
     * 100 Hz screen; software drawing for 16 ms, which leaves moving frames inside 30.
     */
    gpu: ENTRY_TARGETS.gpu,
    software: ENTRY_TARGETS.software,
    /** Frames timed to decide, after the first composed frames have warmed the shaders. */
    entryFrames: 8,
  },

  shadow: {
    map: { smooth: 1024, beautiful: 2048 } as Record<ExploreQuality, number>,
    /** Pulls shadows off thin walls without a gap at the base. */
    bias: -0.00018,
    normalBias: 0.012,
    /** Ortho half-extent is the house radius times this. */
    radiusPad: 1.35,
    /** Penumbra in shadow-map texels; soft sun-patch edges without noisy grain. */
    radius: { smooth: 1, beautiful: 2.2 } as Record<ExploreQuality, number>,
  },

  /** Light captured inside each room (see probes.ts). Size 0 keeps the open-sky light everywhere. */
  probe: {
    size: { smooth: 0, beautiful: 128 } as Record<ExploreQuality, number>,
    /** Metres above the finished floor where a room's light is sampled. */
    height: 1.45,
    near: 0.05,
    far: 1200,
    /** Captured light is already the room's real brightness. */
    intensity: 1,
    /** Captures per room; each extra one adds a bounce of light off the walls. */
    bounces: 2,
    /** Share of the flat sky fill indoor surfaces lose; the room's own bounce replaces it. */
    fillCut: 0.75,
    /** Indoor surfaces' share of the open sky's light where no room capture applies. */
    ambient: 0.35,
    /** Smooth quality captures no rooms: indoor surfaces keep more of the sky's fill and light instead. */
    uncaptured: { fill: 0.9, ibl: 1, balance: [1.02, 1, 0.98] as [number, number, number] },
    blendSeconds: 1.05,
    /**
     * Surfaces take the light of the room they stand in. The person's room and
     * the nearest other one are live at once, so stepping between them changes
     * nothing; a room coming live or going fades over `slotSeconds`.
     */
    slotSeconds: 0.6,
    /** Farthest a room's box may be from the eye and still go live, metres. */
    slotReach: 6,
    /** A closer room must win by this much before it replaces the live neighbour. */
    slotHysteresis: 0.75,
    /** Past a room's box, its light fades over this distance so open-plan rooms meet without a seam. */
    roomSoftMeters: 0.35,
    /** Metres past a room's box where its light still holds, covering the wall and the doorway. */
    holdMeters: 0.65,
    /**
     * Largest brightness correction baked into a capture, in stops: small
     * room-to-room differences vanish, a dark store room still reads darker.
     */
    gainStops: 1,
    /** Cast removed from a capture before it is shown. The grade no longer retints per room. */
    neutral: { strength: 0.94, min: 0.72, max: 1.4 },
    /** Let lamps and the shadow map settle after a daylight change before capturing. */
    settleMs: 450,
    rebuildMs: 250,
  },

  sun: {
    /** Artistic lux. Real noon sun is ~100000; AgX wants this scale. */
    dayLux: 3.2,
    duskLux: 0.35,
    /** Below this altitude (radians) the sun turns warm. */
    warmAltitude: 0.42,
    dayColor: "#fff6e8",
    warmColor: "#ffb068",
    duskColor: "#6e82a8",
  },

  /** Moonlight once the sun is down; far brighter than nature so a night visit still reads. */
  moon: { lux: 0.32, color: "#a9bfe8" },

  fill: {
    dayZenith: "#d6e6f5",
    nightZenith: "#1a2744",
    dayGround: "#c4b5a2",
    nightGround: "#14110e",
    dayIntensity: 0.23,
    nightIntensity: 0.08,
  },

  sky: {
    dayFog: "#d5e0ea",
    duskFog: "#e39a78",
    nightFog: "#0b1020",
    fogNear: 140,
    fogFar: 2600,
    turbidity: 2,
    rayleigh: 2.5,
    mie: 0.003,
    mieDirection: 0.8,
    environmentDay: 0.28,
    environmentNight: 0.12,
    skyFillDay: 0.8,
    skyFillNight: 0.15,
    groundFill: 0.08,
    radiance: 0.22,
    /** Brightest the sky (the sun disc) may be; well inside half-float range. */
    maxRadiance: 2000,
    clouds: 0.22,
  },

  /**
   * The light shading path, for pages drawn by the CPU. Diffuse surfaces, no
   * shadows, no room light capture, no post-processing: only a sky fill and a
   * soft sun for form.
   */
  lite: { fill: 1.25, sun: 1.7, exposureStops: 0.2, /** Storeys above and below the person's still drawn: fewer than with a GPU. */ storeysDrawn: 1 },

  lamps: {
    /** Share of full strength while the sun is up: off, as in a lived-in house at midday. */
    day: 0,
    /** Candela applied to an ExploreLight of intensity 1 (~800 lm). */
    candela: 5,
    max: { smooth: 0, beautiful: 8 } as Record<ExploreQuality, number>,
    fadeLambda: 7,
    /** How often the pool is given to the nearest lamps. */
    retargetMs: 250,
    /** Fittings emit mostly downward; a source this far below the ceiling keeps it from scorching. */
    ceilingClearance: 0.5,
    /** Emissive bulbs and shades at night. */
    glow: 0.4,
    dayGlow: 0.025,
  },

  windows: { inset: 0.45, candela: 9, range: 7, color: "#dceaff" },

  ao: {
    radius: 0.65,
    intensity: 2,
    falloff: 0.8,
    samples: 8,
  },

  bloom: {
    threshold: 2,
    intensity: 0.12,
    smoothing: 0.28,
  },

  /** Display-space finish after AgX (see grade.ts). */
  grade: {
    /** 0 is AgX as is; 1 is a full smoothstep S-curve. */
    contrast: 0.32,
    saturation: 1.06,
    /** Extra saturation for muted colours only. */
    vibrance: 0.18,
    /** Multipliers in display space: cool shade, warm light. */
    shadowTint: [0.985, 0.995, 1.015] as [number, number, number],
    highlightTint: [1.01, 1.0, 0.985] as [number, number, number],
    /** Raises the deepest black slightly, like print film. */
    lift: 0.012,
    /** Peak-to-peak noise in display units; dithers smooth gradients. */
    grain: 0.022,
  },

  vignette: {
    offset: 0.18,
    darkness: 0.3,
  },

  walk: {
    /** Storeys above and below the person's that are still drawn indoors; the rest hide behind floors. */
    storeysDrawn: 2,
    eye: 1.65,
    radius: 0.125,
    /**
     * The walking lens. A wide or square view sees `fovDeg` from top to bottom;
     * an upright phone opens it until its width sees `portraitWideDeg`, up to
     * `maxFovDeg`. The near plane comes in as the lens widens so its corners
     * stay within `nearShare` of the body, never past a wall the body touches.
     */
    lens: { fovDeg: 68, portraitWideDeg: 60, maxFovDeg: 100, near: 0.06, nearShare: 0.8 },
    speed: 2,
    run: 4.5,
    accel: 12,
    lookDamp: 16,
    /** Radians per pixel of drag. */
    lookSens: 0.00215,
    pitchDeg: 80,
    wheelStep: 0.42,
    /** Radians per second while ← or → is held: you can look around without the mouse. */
    turnRate: 1.9,
    /** Radians per pixel of a two-finger swipe: a little calmer than a drag. */
    swipeSens: 0.0016,
    /** Metres walked per pixel of pinch: spreading two fingers to twice their gap walks about two metres. */
    pinchStep: 0.03,
    /** Stairs and floor changes ease in about a fifth of a second. */
    heightLambda: 8,
    /** Metres past the lot line you may still stand. */
    lotMargin: 1.6,
    /** Storey floor must be at or below the feet plus this (metres). */
    storeyReach: 0.5,
    /** Metres of height a step may change across a stair's rails before they stop it. */
    stairEdge: 0.25,
    poseHz: 5,
    lookHz: 4,
    /** The thumb stick a finger draws at the lower right of the view. */
    stick: {
      radiusPx: 48,
      deadZone: 0.14,
      runPast: 1.3,
      /** A finger must move this far before it walks; less is a tap. */
      startPx: 8,
      /**
       * The stick answers in a box at the lower right, around where it rests:
       * this many pixels from the corner, but never more than these shares of
       * the view, so a phone on its side keeps room to look around.
       */
      zone: { widthPx: 220, heightPx: 280, maxWidth: 0.45, maxHeight: 0.55 },
      /** Share of the walking pace and of the ← → turn a full push gives: a thumb is less steady than a key. */
      pace: 0.65,
      turnPace: 0.6,
    },
  },

  fly: {
    speed: 9,
    run: 18,
    accel: 14,
  },

  glide: {
    seconds: 1.2,
    intro: 2.5,
    /** Metres outside the front door. */
    entranceStand: 3,
    /** Metres in front of an element. */
    elementStand: 2.5,
    /** Metres inside a doorway. */
    roomStand: 0.75,
    /**
     * A move that would pass through a wall or a floor blinks instead: the view
     * dims to `color`, the camera moves at `jumpAt` of the way, and the view clears.
     */
    cut: { seconds: 0.7, jumpAt: 0.4, color: "#0b0d10" },
  },

  xray: {
    fadeSeconds: 0.3,
    color: "#d5e3ee",
    roughness: 0.72,
    desat: "#c5ced4",
    /** 0 keeps the prop colour, 1 is fully grey. */
    desatMix: 0.5,
    edge: "#f2f7fb",
  },

  highlight: {
    hover: "#f7fbff",
    hoverOpacity: 0.45,
    picked: "#ffe3a3",
    pickedOpacity: 0.7,
    agentOpacity: 0.55,
  },
} as const;

export const AGENT_TINT: Record<string, string> = {
  added: "#7dbe8a",
  changed: "#e2b15a",
  pulse: "#f4f1ea",
  attention: "#e08a62",
  select: "#9eb6d4",
  hover: LOOK.highlight.hover,
  picked: LOOK.highlight.picked,
};

export function shadowMapSize(quality: ExploreQuality): number {
  return LOOK.shadow.map[quality];
}

export function maxLamps(quality: ExploreQuality): number {
  return LOOK.lamps.max[quality];
}

export function dprCap(quality: ExploreQuality, displayDpr = Infinity): number {
  return Math.min(LOOK.dpr[quality], displayDpr);
}
