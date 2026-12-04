/**
 * English plural for quantity labels. Handles -y → -ies (Lavatory → Lavatories)
 * and a few irregulars used in the catalogue.
 */
const IRREGULAR: Record<string, string> = {
  lavatory: "lavatories",
};

function applyCase(source: string, next: string): string {
  if (source === source.toUpperCase()) return next.toUpperCase();
  if (source[0] && source[0] === source[0].toUpperCase()) {
    return next.charAt(0).toUpperCase() + next.slice(1);
  }
  return next;
}

export function pluralize(count: number, singular: string, plural?: string): string {
  if (count === 1) return singular;
  if (plural) return applyCase(singular, plural);

  const parts = singular.split(/\s+/);
  const last = parts[parts.length - 1] ?? singular;
  const key = last.toLowerCase();
  const irregular = IRREGULAR[key];
  let lastPlural: string;
  if (irregular) {
    lastPlural = applyCase(last, irregular);
  } else if (/[^aeiou]y$/i.test(last)) {
    lastPlural = last.slice(0, -1) + (last.endsWith("Y") ? "IES" : "ies");
  } else if (/(s|x|z|ch|sh)$/i.test(last)) {
    lastPlural = last + (/[A-Z]+$/.test(last) ? "ES" : "es");
  } else {
    lastPlural = last + (/[A-Z]+$/.test(last) ? "S" : "s");
  }
  if (parts.length === 1) return lastPlural;
  return [...parts.slice(0, -1), lastPlural].join(" ");
}

export function countedLabel(count: number, singular: string, plural?: string): string {
  return `${count} ${pluralize(count, singular, plural)}`;
}

/** Average uppercase glyph width as a fraction of font size (Geist-ish + tracking). */
const ROOM_CHAR_EM = 0.68;

/** How far past a narrow room's width its smallest label may run. */
const ROOM_LABEL_OVERRUN = 1.25;

/**
 * Wrap a room name to at most two lines given a character budget.
 * Breaks only between words: a single word stays whole ("ENSUITE", never
 * "ENSU / ITE"), and the layout shrinks the type to fit it instead.
 */
export function wrapRoomName(name: string, maxChars: number): string[] {
  const raw = name.trim().replace(/\s+/g, " ").toUpperCase();
  if (raw.length === 0) return ["ROOM"];
  const limit = Math.max(1, Math.floor(maxChars));
  if (raw.length <= limit) return [raw];
  const words = raw.split(" ");
  if (words.length >= 2) {
    let bestI = 1;
    let bestScore = Infinity;
    for (let i = 1; i < words.length; i += 1) {
      const a = words.slice(0, i).join(" ");
      const b = words.slice(i).join(" ");
      const overflow = Math.max(0, a.length - limit) + Math.max(0, b.length - limit);
      const score = overflow * 10 + Math.abs(a.length - b.length);
      if (score < bestScore) {
        bestScore = score;
        bestI = i;
      }
    }
    return [words.slice(0, bestI).join(" "), words.slice(bestI).join(" ")];
  }
  return [raw];
}

interface RoomLabelLayout {
  lines: string[];
  fontPx: number;
  showArea: boolean;
  hidden: boolean;
}

/**
 * Screen-space room label layout. Font 9–14 px; hide under ~24 px; drop the
 * area line when height is tight; wrap long names to two lines at a word
 * break. A name that still does not fit drops to 7 px and may run a little
 * past a narrow room rather than being cut mid-word.
 */
export function layoutRoomLabel(opts: { name: string; widthPx: number; heightPx: number }): RoomLabelLayout {
  const minSide = Math.min(opts.widthPx, opts.heightPx);
  if (minSide < 24 || opts.widthPx < 18) {
    return { lines: [], fontPx: 9, showArea: false, hidden: true };
  }
  for (let font = 14; font >= 9; font -= 1) {
    const charW = font * ROOM_CHAR_EM;
    const maxChars = Math.max(1, Math.floor(opts.widthPx / charW));
    const lines = wrapRoomName(opts.name, maxChars);
    const longest = Math.max(...lines.map((l) => l.length), 1);
    const textW = longest * charW;
    const lineH = font * 1.2;
    const blockH = lines.length * lineH;
    if (textW > opts.widthPx + 0.75) continue;
    if (blockH > opts.heightPx) continue;
    const areaH = font * 0.95 + 4;
    const showArea = blockH + areaH <= opts.heightPx - 2;
    return { lines, fontPx: font, showArea, hidden: false };
  }
  const font = 7;
  const lines = wrapRoomName(opts.name, opts.widthPx / (font * ROOM_CHAR_EM));
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const fits = longest * font * ROOM_CHAR_EM <= opts.widthPx * ROOM_LABEL_OVERRUN && lines.length * font * 1.2 <= opts.heightPx;
  return fits
    ? { lines, fontPx: font, showArea: false, hidden: false }
    : { lines: [], fontPx: 9, showArea: false, hidden: true };
}
