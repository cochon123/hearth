"use client";

import { useFrame } from "@react-three/fiber";
import { Vector2 } from "three";

const scratch = new Vector2();

/** What a renderer draws at, and what the canvas holds it to (CSS pixels). */
interface SizedRenderer {
  getSize(target: Vector2): Vector2;
  setSize(width: number, height: number, updateStyle?: boolean): void;
}

/**
 * The canvas's size is the one its container measured (R3F's `size`). The post-processing composer sets the renderer's size from its own copy when it is rebuilt (a lighter or richer finish
 * after a slow stretch, which is exactly what resizing the window brings on), and that copy can be older than the container: the renderer then draws at, and the canvas is styled to, a size the
 * container has already left, and nothing sets it right again because the measured size has not changed since. Puts the renderer back on the measured size. Returns whether it had to.
 */
export function realignRenderer(gl: SizedRenderer, size: { width: number; height: number }): boolean {
  gl.getSize(scratch);
  if (Math.abs(scratch.x - size.width) < 0.01 && Math.abs(scratch.y - size.height) < 0.01) return false;
  gl.setSize(size.width, size.height, true);
  return true;
}

/**
 * Mount once inside a `Canvas` that has a post-processing composer. Runs before the composer draws (it draws at priority 1), so the frame it draws is at the container's size.
 */
export function KeepRendererSize() {
  useFrame(({ gl, size, invalidate }) => {
    if (realignRenderer(gl, size)) invalidate();
  });
  return null;
}
