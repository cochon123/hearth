/**
 * The company's colour on the page's main controls. In a light theme the controls take the company's own colour, with white or near-black words on them, whichever reads better; a dark theme
 * keeps the studio's, because a company colour picked for a white page rarely reads on a dark one.
 */

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast of two colours' luminances. */
function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The words that read on a company colour: white, else near-black. */
export function wordsOn(hex: string): string {
  const l = luminance(hex);
  return contrast(l, 1) >= contrast(l, luminance("#1a1a1a")) ? "#ffffff" : "#1a1a1a";
}

/** The style sheet that gives the page's main controls the company's colour (`#rrggbb`). */
export function companyColours(colors: { primary: string; accent: string }): string {
  return `:root:not(.dark) { --primary: ${colors.primary}; --primary-foreground: ${wordsOn(colors.primary)}; --ring: ${colors.primary}; }`;
}
