/**
 * The camera's pose, written every frame by the walkthrough. The store's pose
 * is published a few times a second for chat and the HUD; anything that has to
 * move smoothly with the camera (the map's marker) reads this instead.
 */
export const livePose = { x: 0, z: 0, yaw: 0 };
