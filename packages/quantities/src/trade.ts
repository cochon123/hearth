/**
 * Trade conventions: how a trade counts what the takeoff measured. A sheet size, a waste allowance, a rule for how a sheet is cut, live HERE, on top of the physical lines, and nowhere below:
 * the takeoff does not know a sheet. A convention is a plain object handed in, so a different trade, a different supplier or a different country is a different object, and the same
 * wall has the same area under all of them.
 *
 * The one example: drywall (plasterboard) sheets to line the walls. Each wall is lined on the faces that look at a room; a wall's sheets are counted on their own (a sheet is not shared between two
 * walls: it is cut at the corner); the waste allowance is on the area; the sheets are the whole sheets that area needs.
 */
import type { Fact, Takeoff } from "./takeoff";

export interface DrywallConvention {
  /** A sheet, millimetres. */
  sheetWidth: number;
  sheetHeight: number;
  /** The share added for cuts and breakage, of the area covered (0.1 is ten per cent). */
  waste: number;
}

/** A common metric sheet, 1 200 by 2 400, and a tenth over. A convention, not a fact: change it and the sheets change and the areas do not. */
export const DEFAULT_DRYWALL: DrywallConvention = { sheetWidth: 1200, sheetHeight: 2400, waste: 0.1 };

/** A trade's count of something, with the physical lines it stands on. */
export interface TradeLine {
  id: string;
  quantity: number;
  unit: "sheet";
  /** The convention it was counted under. */
  convention: DrywallConvention;
  /** The physical area covered, m²: the very lines of the takeoff (`wall.area/<type>/room`), not a number of its own. */
  covered: number;
  /** The products it is counted from, by id. */
  products: string[];
  /** How many sheets each product needs, in the order of `products`. */
  perProduct: number[];
}

/** Drywall sheets for the walls: a line of sheets for the faces that look at a room. */
export function drywallSheets(t: Takeoff, convention: DrywallConvention = DEFAULT_DRYWALL): TradeLine {
  const sheetArea = (convention.sheetWidth / 1000) * (convention.sheetHeight / 1000);
  // a wall's lined faces: the facts `wall.area/<type>/room`, one for each wall
  const byWall = new Map<string, number>();
  for (const f of t.facts) if (isRoomFacing(f)) byWall.set(f.product, (byWall.get(f.product) ?? 0) + f.quantity);
  const products = [...byWall.keys()].sort();
  const perProduct = products.map((p) => Math.ceil((byWall.get(p)! * (1 + convention.waste)) / sheetArea - 1e-9));
  const covered = products.reduce((n, p) => n + byWall.get(p)!, 0);
  return { id: "drywall.sheets", quantity: perProduct.reduce((n, k) => n + k, 0), unit: "sheet", convention, covered, products, perProduct };
}

const isRoomFacing = (f: Fact): boolean => f.group.startsWith("wall.area/") && f.group.endsWith("/room");
