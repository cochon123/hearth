/** Yaw 0 looks toward world -z. Positive yaw turns left. */

export function forwardXZ(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/** Yaw that looks from a point toward a horizontal offset. */
export function yawToward(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

export function pitchToward(dx: number, dy: number, dz: number): number {
  const horiz = Math.hypot(dx, dz);
  return Math.atan2(dy, horiz);
}

/** Shortest signed step from `from` toward `to`, in radians. */
export function angleDelta(from: number, to: number): number {
  let d = to - from;
  const turn = Math.PI * 2;
  while (d > Math.PI) d -= turn;
  while (d < -Math.PI) d += turn;
  return d;
}

export function lerpAngle(from: number, to: number, t: number): number {
  return from + angleDelta(from, to) * t;
}

export function clampPitch(pitch: number, limitDeg: number): number {
  const limit = (limitDeg * Math.PI) / 180;
  return Math.min(limit, Math.max(-limit, pitch));
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}
