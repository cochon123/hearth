/**
 * The locale the chat's clock and dates are written in: the browser's own, as before the words moved into tables. The words around them and the month names are the language's. The studio switches
 * these to the language's formats when it gets a language setting (docs/rebuild/step6-layouts.md, slice S7a).
 */
export const BROWSER_FORMAT_LOCALE = new Intl.DateTimeFormat().resolvedOptions().locale;
