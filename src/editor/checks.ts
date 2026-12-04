/**
 * The plan check on the main thread: loading `@hearth/checks` gives the engine its architecture reader, and the store's history says which document each shape came from, so the check reads
 * the revision the editor holds instead of importing the shape again. Imported for its effect by everything that checks a house here (the store, the analysis worker's caller).
 */
import { resolveSourcesWith } from "@hearth/checks";
import { markChecksLoaded } from "./checks-loader";
import { checkSourceOf } from "./live-session";

resolveSourcesWith(checkSourceOf);
markChecksLoaded();
