/**
 * A test that opens a house in the studio's store imports this first. It is what the studio has loaded by the time a person can open a house: the model on the history (a house opened in the store is on it),
 * the checks the studio runs on a house, the plan check it loads a moment after its shell has painted (so a house a test opens is checked at once, as before), and the house service it keeps its houses in
 * (here one of its own, in memory: a test that wants another sets it).
 *
 * The test setup used to load all of this before every test file, and most files do not open a house: the files that do say so in one line, and the others do not wait for it.
 */
import { loadLiveParts } from "@/editor/live-session";

await loadLiveParts();
await import("@hearth/checks");
await import("@/editor/checks");
const { setHouseLink } = await import("@/editor/house-link");
const { memoryHouseLink } = await import("@/editor/house-link-memory");
setHouseLink(memoryHouseLink());
