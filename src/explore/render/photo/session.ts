/**
 * Set while a picture is being taken from somewhere other than where the
 * person stands. Things that sample the camera a few times a second (which
 * measurements to show, which labels are near) skip those frames, so the
 * person's view never picks up the picture's camera.
 */
export const photoSession = { active: false };
