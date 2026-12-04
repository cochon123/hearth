/**
 * The 3D view's words (the `views` table). Imported by the 3D view, so they load with it.
 */
import table from "./compiled/en/views";
import { domain } from "./runtime";

export const views = domain("views", table);
