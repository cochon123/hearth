/**
 * The four rules of step 6 (docs/rebuild/step6-layouts.md, section 3.1), registered once in `eslint.config.mjs` as `hearth/<name>`. Each slice fills its own module and switches it on in its own
 * allow-list (`eslint-rules/allowlists/<name>.json`); neither this file nor the config changes again.
 */
import { layoutReads } from "./layout-reads.mjs";
import { noDesktopBridge } from "./no-desktop-bridge.mjs";
import { noRawButton } from "./no-raw-button.mjs";
import { wordsFromTables } from "./words-from-tables.mjs";

export const step6Rules = {
  "no-desktop-bridge": noDesktopBridge,
  "words-from-tables": wordsFromTables,
  "no-raw-button": noRawButton,
  "layout-reads": layoutReads,
};
