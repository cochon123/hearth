import { followProgress, paintPlan, type InkColors, type InkSheet } from "./plan-ink";

/**
 * Inks the opening screen's plan on a canvas handed over by the page. Building
 * the house keeps the page busy for long stretches; drawing here keeps the
 * pen moving smoothly through them.
 */

export type InkMessage =
  | { type: "canvas"; canvas: OffscreenCanvas }
  | { type: "sheet"; sheet: InkSheet; colors: InkColors }
  | { type: "size"; width: number; height: number }
  | { type: "progress"; target: number; ready: boolean };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<InkMessage>) => void) | null;
  requestAnimationFrame?: (callback: (now: number) => void) => number;
};

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
let sheet: InkSheet | null = null;
let colors: InkColors | null = null;
let target = 0;
let ready = false;
let shown = 0;
let last = 0;
let running = false;

function nextFrame(callback: (now: number) => void): void {
  if (scope.requestAnimationFrame) scope.requestAnimationFrame(callback);
  else setTimeout(() => callback(performance.now()), 16);
}

function frame(now: number): void {
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
  last = now;
  shown = followProgress(shown, target, ready, dt);
  if (ctx && sheet && colors && canvas) paintPlan(ctx, sheet, colors, shown, canvas.width, canvas.height);
  // Once the house is ready and the plan is complete there is nothing left to move.
  if (ready && shown >= 1) {
    running = false;
    last = 0;
    return;
  }
  nextFrame(frame);
}

function wake(): void {
  if (running) return;
  running = true;
  nextFrame(frame);
}

scope.onmessage = ({ data }) => {
  if (data.type === "canvas") {
    canvas = data.canvas;
    ctx = canvas.getContext("2d");
  } else if (data.type === "sheet") {
    sheet = data.sheet;
    colors = data.colors;
  } else if (data.type === "size") {
    if (!canvas) return;
    canvas.width = data.width;
    canvas.height = data.height;
  } else {
    target = data.target;
    ready = data.ready;
  }
  wake();
};
