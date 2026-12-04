import type { PropDevice as ElectricalDeviceElement, PropDevice as ElectricalPanelElement } from "./contracts";
import type { ExploreBuildContext, ExplorePropBuilder } from "./contracts";
import { compose, finishOf, part, placedMatrix, type LocalLight, type Solid } from "./place";
import { finishedCeilingM } from "./mount";
import { wallMount } from "./mount";
import { LOOK } from "./roles";
import { box, cylinder, shade, qualityDetail } from "./shapes";

/** Tiny wall controls have crisp faceplates; light diffusers supply real room light. */
export function buildElectrical(el: ElectricalDeviceElement | ElectricalPanelElement, ctx: ExploreBuildContext): ReturnType<ExplorePropBuilder> {
  const body = finishOf(ctx, el.id, "body", el.kind === "electrical.panel" ? LOOK.steel : LOOK.white);
  const accent = finishOf(ctx, el.id, "accent", LOOK.white);
  const radial = Math.max(qualityDetail(ctx.quality, ctx.lite).radial, ctx.quality === "smooth" ? 16 : 32);
  const solids: Solid[] = [];
  const lights: LocalLight[] = [];
  if (el.kind === "electrical.panel") {
    solids.push(part(box(0.4, 0.7, 0.008), [0, 0, 0.004], body.material, "body"));
    solids.push(part(box(0.36, 0.65, 0.004), [0, 0, 0.01], body.material, "body"));
    solids.push(part(box(0.014, 0.05, 0.01), [0.13, 0, 0.016], LOOK.dark));
    return compose(solids, lights, wallMount(ctx, el, Math.max(350, el.mountHeightMm || 1500), false, 400, 700), el.id, el.levelId, "device");
  }
  const type = el.deviceType;
  const ceiling = ["ceiling-light", "recessed-light", "pendant", "fan", "smoke-detector", "co-detector"].includes(type);
  const lit = ["ceiling-light", "recessed-light", "pendant", "wall-sconce", "exterior-light"].includes(type);
  const detector = type === "smoke-detector" || type === "co-detector";
  // Distance from the finished ceiling down to the fitting's origin, so each body meets the ceiling.
  const drop = type === "pendant" ? 0.65 : type === "fan" ? 0.2 : 0.0125;
  const matrix = ceiling
    ? placedMatrix([el.position.x / 1000, finishedCeilingM(ctx, el.position) - drop, el.position.y / 1000], 0)
    : wallMount(ctx, el, el.mountHeightMm, type === "exterior-light", 95, lit ? 180 : 90);
  if (ceiling) {
    const radius = detector || type === "recessed-light" ? 0.055 : 0.13;
    if (type === "pendant") {
      solids.push(part(cylinder(0.003, 0.003, 0.64, 6), [0, 0.32, 0], LOOK.black));
      solids.push(part(cylinder(.04, .04, .015, radial), [0, .6425, 0], body.material, "body"));
      solids.push(part(shade(0.13, 0.04, 0.11, 16), [0, -0.055, 0], body.material, "body"));
      solids.push(part(cylinder(.112, .112, 0.006, radial), [0, -0.09, 0], LOOK.glow, undefined, { cast: false }));
      for (const axis of ["x", "z"] as const) solids.push(part(cylinder(.003, .003, .08, 6, axis), [0, -.002, 0], LOOK.black));
    } else if (type === "fan") {
      solids.push(part(cylinder(0.01, 0.01, 0.18, 6), [0, 0.11, 0], body.material, "body"));
      solids.push(part(cylinder(0.045, 0.045, 0.04, 8), [0, 0, 0], body.material, "body"));
      for (let i = 0; i < 3; i += 1) {
        const a = i * Math.PI * 2 / 3;
        solids.push(part(box(0.28, 0.008, 0.055), [Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16], body.material, "body", { rotY: -a }));
      }
    } else {
      solids.push(part(cylinder(radius, radius, 0.025, radial), [0, 0, 0], body.material, "body"));
      if (lit) solids.push(part(cylinder(radius * 0.88, radius * 0.88, 0.008, radial), [0, -0.016, 0], LOOK.glow, undefined, { cast: false, receive: false }));
      if (detector) for (let i = 0; i < 4; i += 1) solids.push(part(box(0.005, 0.002, 0.024), [(i - 1.5) * 0.014, -.013, 0], LOOK.dark));
    }
  } else if (lit) {
    solids.push(part(box(0.07, 0.18, 0.008), [0, 0, 0.004], accent.material, "accent"));
    solids.push(part(box(0.095, 0.15, 0.05), [0, 0, 0.035], body.material, "body"));
    solids.push(part(box(0.08, 0.12, 0.008), [0, 0, 0.066], LOOK.glow, undefined, { cast: false }));
  } else {
    const large = type === "ev-charger" || type === "disconnect";
    solids.push(part(box(large ? 0.22 : 0.086, large ? 0.35 : 0.086, 0.008), [0, 0, 0.004], body.material, "body"));
    if (!large) for (const y of [-0.035, 0.035]) solids.push(part(cylinder(0.002, 0.002, 0.001, 4, "z"), [0, y, .008], LOOK.steel));
    if (type.includes("switch")) solids.push(part(box(0.027, 0.045, 0.006), [0, 0, 0.011], accent.material, "accent", { rotX: -0.08 }));
    else if (type === "dimmer") solids.push(part(cylinder(0.016, 0.016, 0.012, 8, "z"), [0, 0, .014], accent.material, "accent"));
    else if (type.endsWith("-outlet")) {
      solids.push(part(cylinder(0.026, 0.026, 0.002, 8, "z"), [0, 0, 0.009], accent.material, "accent"));
      for (const x of [-0.012, 0.012]) solids.push(part(box(0.004, 0.013, 0.002), [x, 0.003, 0.011], LOOK.dark, undefined, { rotZ: x < 0 ? -0.25 : 0.25 }));
      solids.push(part(box(0.01, 0.004, 0.002), [0, -0.014, 0.011], LOOK.dark));
    } else if (type.includes("receptacle")) {
      for (const y of [-0.019, 0.019]) {
        for (const x of [-0.009, 0.009]) solids.push(part(box(0.004, x < 0 ? 0.011 : 0.008, 0.002), [x, y + 0.003, 0.009], LOOK.dark));
        solids.push(part(cylinder(0.003, 0.003, 0.002, 4, "z"), [0, y - 0.009, 0.009], LOOK.dark));
      }
      if (type === "gfci-receptacle") for (const x of [-0.009, 0.009]) solids.push(part(box(0.008, 0.006, 0.003), [x, 0, .0095], accent.material, "accent"));
      if (type === "usb-receptacle") for (const x of [-0.012, 0.012]) solids.push(part(box(0.012, 0.004, 0.002), [x, 0, .009], LOOK.dark));
    } else if (type === "doorbell") {
      solids.push(part(cylinder(0.015, 0.015, .008, 8, "z"), [0, 0, 0.012], accent.material, "accent"));
    } else {
      solids.push(part(box(large ? 0.13 : 0.055, large ? 0.1 : 0.035, 0.004), [0, 0.008, 0.01], LOOK.screen));
      solids.push(part(cylinder(0.012, 0.012, 0.006, 8, "z"), [0, -0.023, .011], accent.material, "accent"));
    }
  }
  if (lit) lights.push({ at: ceiling ? [0, -0.02, 0] : [0, 0, 0.15], color: "#ffe4bd", intensity: 1, distance: 6 });
  return compose(solids, lights, matrix, el.id, el.levelId, "device");
}
