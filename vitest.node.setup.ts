/**
 * Every plain node test (the shared `node` project: the engine's own tests and the files that mock a module are not in it) sees the program as the app does, with the checks loaded: a sample house is built with
 * the room reader, 339 elements, in every file whatever the order the files run in, and a house is checked by the building's readers. A file that needs less than that is isolated (`vitest.isolation.mts`).
 */
import "@hearth/checks";
