/**
 * The ink of a drawing on a dark page. The drawing is made once, in the colours of a sheet of white paper; a reader on a dark page asks the painter for it in the dark theme, and the painter says
 * what each of its colours is there. Not an inversion of the whole: the lines and the cut walls are turned round (a black pen on white is a light pen on dark, and the poché stays the heaviest mass
 * on the page), the greys keep their order, and the tints (the glass, the roof, the footing) are made dark tints of the same hue rather than left bright on a dark page. The paper is whatever
 * the page is.
 */
export type Theme = "light" | "dark";

/** What each colour the painters use becomes on a dark page. A grey that is not here is turned round (255 less each channel). */
const DARK: Readonly<Record<string, string>> = {
  "#111111": "#eeeeee", // pen
  "#1a1a1a": "#e8e8e8", // text
  "#262626": "#d9d9d9", // the poché
  "#5f5f5f": "#a3a3a3", // muted
  "#8c8c8c": "#7a7a7a", // furniture
  "#3a3a3a": "#c4c4c4", // fixtures
  "#a8a8a8": "#7d7d7d", // a wall that bears nothing
  "#c9c9c9": "#8f8f8f", // the cut, undivided
  "#cfcfcf": "#4a4a4a", // a screened wall that bears
  "#e3e3e3": "#363636", // a screened wall that does not
  "#9a9a9a": "#6a6a6a", // a screened outline
  // tints
  "#e4ecf0": "#25323b", // glass
  "#efece8": "#34312d", // a roof surface
  "#8a8480": "#9a948e", // a roof cut
  "#efebe4": "#37332d", // a footing
};

/** The colour to write for a colour of the drawing: as drawn in the light theme; in the dark one, what it is on a dark page, with `paper` (the page's own colour) for the white of the paper. */
export function inkFor(theme: Theme, paper = "#09090b"): (color: string) => string {
  if (theme === "light") return (c) => c;
  return (c) => {
    const k = c.toLowerCase();
    if (k === "#ffffff") return paper;
    const known = DARK[k];
    if (known) return known;
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(k);
    if (!m) return c;
    const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => parseInt(h, 16)) as [number, number, number];
    if (r !== g || g !== b) return c;
    const v = (255 - r).toString(16).padStart(2, "0");
    return `#${v}${v}${v}`;
  };
}
