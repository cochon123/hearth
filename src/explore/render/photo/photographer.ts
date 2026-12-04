import type { PerspectiveCamera, WebGLRenderer } from "three";
import { PHOTO_ASPECT, type ShotPose } from "./framing";
import { photoSession } from "./session";

/**
 * Taking a picture from somewhere the person is not. The walkthrough's own
 * camera is borrowed for one frame: moved, drawn with every effect, read,
 * and put back before the frame is shown, so the person never sees it move.
 */

export interface Darkroom {
  gl: WebGLRenderer;
  camera: PerspectiveCamera;
  /** Draw one full frame, with every effect. */
  render(): void;
  /** Light and dress the house for the camera now in place; returns how to undo it. */
  stage(pose: ShotPose, keepXray: boolean): () => void;
}

export interface Picture {
  image: string;
  width: number;
  height: number;
}

/**
 * Copy what was just drawn into a JPEG of the picture's shape. The canvas
 * holds the picture squeezed to the window's shape; drawing it back at the
 * picture's own proportions undoes the squeeze.
 */
export function develop(source: HTMLCanvasElement, aspect: number, maxEdge: number): Picture | null {
  const edge = Number.isFinite(maxEdge) ? Math.max(16, Math.floor(maxEdge)) : 1024;
  const width = aspect >= 1 ? edge : Math.max(1, Math.round(edge * aspect));
  const height = aspect >= 1 ? Math.max(1, Math.round(edge / aspect)) : edge;
  const picture = document.createElement("canvas");
  picture.width = width;
  picture.height = height;
  const context = picture.getContext("2d");
  if (!context || source.width < 2 || source.height < 2) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, source.width, source.height, 0, 0, width, height);
  return { image: picture.toDataURL("image/jpeg", 0.88), width, height };
}

/** One picture from `pose`; everything is back as it was when this returns. */
export function takePicture(room: Darkroom, pose: ShotPose, keepXray: boolean, maxEdge: number): Picture | null {
  const { camera } = room;
  const position = camera.position.clone();
  const quaternion = camera.quaternion.clone();
  const { fov, aspect } = camera;
  let undo: (() => void) | null = null;
  photoSession.active = true;
  try {
    camera.position.set(pose.x, pose.y, pose.z);
    camera.rotation.set(pose.pitch, pose.yaw, 0, "YXZ");
    camera.fov = pose.fovDeg;
    camera.aspect = PHOTO_ASPECT;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    undo = room.stage(pose, keepXray);
    room.render();
    return develop(room.gl.domElement, PHOTO_ASPECT, maxEdge);
  } finally {
    camera.position.copy(position);
    camera.quaternion.copy(quaternion);
    camera.fov = fov;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    undo?.();
    photoSession.active = false;
  }
}
