import { LOOK } from "./look";

/**
 * Where the sun sits, and the colours that follow it.
 * North is degrees clockwise from the top of the plan (see `siteNorthDeg`).
 * World +x is plan east when north is plan-up; world +z is plan south.
 */

export interface SunSample {
  /** Unit vector from the ground toward the sun. */
  direction: [number, number, number];
  /** Radians above the horizon. Negative at night. */
  altitude: number;
  /** Compass bearing, radians clockwise from true north. */
  azimuth: number;
}

export interface SkySample extends SunSample {
  /** 0 when the sun is down, 1 at full day. */
  daylight: number;
  /** 0 in the bright middle of the day, 1 when lamps should be fully on. */
  night: number;
  sunColor: string;
  sunLux: number;
  fog: string;
  zenith: string;
  ground: string;
  fillLux: number;
}

const DEG = Math.PI / 180;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function mixHex(a: string, b: string, t: number): string {
  const u = clamp01(t);
  const pa = hexRgb(a);
  const pb = hexRgb(b);
  const r = Math.round(pa[0] + (pb[0] - pa[0]) * u);
  const g = Math.round(pa[1] + (pb[1] - pa[1]) * u);
  const bl = Math.round(pa[2] + (pb[2] - pa[2]) * u);
  return `#${toHex(r)}${toHex(g)}${toHex(bl)}`;
}

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function toHex(n: number): string {
  return n.toString(16).padStart(2, "0");
}

/** Solar position for a northern-hemisphere day. Declination is fixed (no date). */
export function sunFromTime(timeOfDay: number, northDeg: number, latitudeDeg = LOOK.latitudeDeg): SunSample {
  const hours = ((timeOfDay % 24) + 24) % 24;
  const lat = latitudeDeg * DEG;
  const dec = LOOK.declinationDeg * DEG;
  const hourAngle = (hours - 12) * 15 * DEG;

  const sinAlt = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hourAngle);
  const altitude = Math.asin(Math.min(1, Math.max(-1, sinAlt)));
  const cosAlt = Math.cos(altitude);

  let azimuth = 0;
  if (cosAlt > 1e-5) {
    const cosAz = (Math.sin(dec) - Math.sin(altitude) * Math.sin(lat)) / (cosAlt * Math.cos(lat));
    azimuth = Math.acos(Math.min(1, Math.max(-1, cosAz)));
    if (hourAngle > 0) azimuth = Math.PI * 2 - azimuth;
  } else if (sinAlt < 0) {
    azimuth = hourAngle > 0 ? Math.PI * 1.5 : Math.PI * 0.5;
  }

  // Horizontal direction of the sun in plan axes, before the lot is rotated:
  // azimuth 0 (north) is world -z, 90° (east) is world +x.
  const localX = Math.sin(azimuth);
  const localZ = -Math.cos(azimuth);
  const north = ((northDeg % 360) + 360) % 360 * DEG;
  const cosN = Math.cos(north);
  const sinN = Math.sin(north);
  const hx = localX * cosN - localZ * sinN;
  const hz = localX * sinN + localZ * cosN;
  const horiz = Math.max(0, cosAlt);
  const direction: [number, number, number] = [hx * horiz, Math.sin(altitude), hz * horiz];
  const len = Math.hypot(direction[0], direction[1], direction[2]) || 1;
  direction[0] /= len;
  direction[1] /= len;
  direction[2] /= len;

  return { direction, altitude, azimuth };
}

/** How strongly interior lamps should burn, 0 in the afternoon and 1 at night. */
export function nightAmount(timeOfDay: number): number {
  const t = ((timeOfDay % 24) + 24) % 24;
  if (t <= 6.5 || t >= 19.5) return 1;
  if (t < 8) return 1 - (t - 6.5) / 1.5;
  if (t > 17.5) return (t - 17.5) / 2;
  return 0;
}

export function skyFromTime(timeOfDay: number, northDeg: number): SkySample {
  const sun = sunFromTime(timeOfDay, northDeg);
  const daylight = clamp01((sun.altitude * (180 / Math.PI) + 6) / 14);
  const night = nightAmount(timeOfDay);
  const low = sun.altitude < LOOK.sun.warmAltitude && sun.altitude > -0.05;
  const sunColor = daylight < 0.08 ? LOOK.sun.duskColor : low ? LOOK.sun.warmColor : LOOK.sun.dayColor;
  const sunLux = LOOK.sun.duskLux + (LOOK.sun.dayLux - LOOK.sun.duskLux) * daylight * (low ? 0.72 : 1);
  const fog = mixHex(mixHex(LOOK.sky.dayFog, LOOK.sky.duskFog, low && daylight > 0.05 ? 1 - daylight : 0), LOOK.sky.nightFog, 1 - daylight);
  const zenith = mixHex(LOOK.fill.dayZenith, LOOK.fill.nightZenith, 1 - daylight);
  const ground = mixHex(LOOK.fill.dayGround, LOOK.fill.nightGround, 1 - daylight);
  const fillLux = LOOK.fill.nightIntensity + (LOOK.fill.dayIntensity - LOOK.fill.nightIntensity) * daylight;
  return { ...sun, daylight, night, sunColor, sunLux, fog, zenith, ground, fillLux };
}

/** Lamp strength multiplier: dim while the sun is up, full at night. */
export function lampStrength(timeOfDay: number): number {
  const night = nightAmount(timeOfDay);
  return LOOK.lamps.day + (1 - LOOK.lamps.day) * night;
}
