/**
 * How a canvas that is costly to redraw follows its container (the `resize` option of a react-three-fiber `Canvas`): a new size is taken once the container has been still for a moment, not at every
 * step of a window or divider drag, which would reallocate every drawing buffer of the finish at every step. Until then the old picture is stretched over the canvas (`hearth-settled-canvas` in
 * globals.css), so the canvas always fills its area.
 */
export const SETTLED_RESIZE = { scroll: true, debounce: { scroll: 120, resize: 120 } } as const;
