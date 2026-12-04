/**
 * The walkthrough's words (the `walkthrough` table). Imported by the walkthrough's screens, so they load with it.
 */
import table from "./compiled/en/walkthrough";
import { domain } from "./runtime";

export const walkthrough = domain("walkthrough", table);
