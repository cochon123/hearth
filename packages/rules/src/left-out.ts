/**
 * What the importer holds back from a house, and how the ledger owes it.
 *
 * A house that comes through the importer (the bench, the scoreboard, the AI's house tools: the language package imports every edited shape) can lose things on the way: an opening that fits none of
 * its walls, a room no walls close round, a wall laid on another. The importer keeps a record of each (`@hearth/model` `Loss`), and the building it makes has nothing where they were. A ledger made of
 * the building alone would owe nothing for what is not in it, so a house would read better for having lost something: a wall mostly holes, with its holes left out, passes. It must not.
 *
 * Each loss or repair is owed as a failed debt. Only the explicitly harmless entries are exempt.
 *
 * What each loss is called and why it happened are words, in the `ledger` table of `@hearth/words` (`loss.entry.<code>`), by the same code.
 */
interface LossEntry {
  /** The piece is in the building all the same (redefined, not taken out): what it owes it still owes. */
  stays?: true;
}

/** Every loss the ledger owes, by the importer's code. All codes owe a debt unless explicitly exempted. */
export const LOSSES: Readonly<Record<string, LossEntry>> = {
  "opening.dropped": {},
  "opening.no-wall": {},
  "room.no-face": {},
  "room.shares-face": {},
  "room.degenerate": {},
  "wall.overlaps": {},
  "wall.duplicate": {},
  "wall.too-short": {},
  "wall.crosses": {},
  "wall.degenerate": {},
  "wall.sliver": {},
  "wall.clear-outline": {},
  "fixture.outside-space": {},
  "furnishing.outside-space": {},
  "furnishing.size": {},
  "fitting.size": {},
  "fitting.self-control": {},
  "line.size": {},
  "line.path": {},
  "circuit.panel": {},
  "post.size": {},
  "post.order": {},
  "post.reach": {},
  "post.outside-storey": {},
  "beam.size": {},
  "beam.too-short": {},
  "beam.end-unsupported": {},
  "beam.support-off": {},
  "beam.support-role": {},
  "beam.cycle": {},
  "run.not-modelled": {},
  "roof.nothing-to-cover": {},
  "stair.no-partner": {},
  "stair.not-stacked": {},
  "zone.no-rooms": {},
  "element.no-storey": {},
  "element.unsupported": {},
  "opening.clamped": { stays: true },
  "opening.lintel-unread": { stays: true },
  "opening.lintel-clamped": { stays: true },
  "beam.end-moved": { stays: true },
  "circuit.no-panel": {},
  "zone.room-lost": { stays: true },
  "service.ref-lost": { stays: true },
  "fitting.electrical-unknown": { stays: true },
  "fitting.wall-lost": { stays: true },
  "fitting.room-differs": { stays: true },
  "finish.height-dropped": { stays: true },
  "finish.host-not-carried": {},
  "finish.material": {},
  "house.clamped": { stays: true },
  "house.setback": { stays: true },
  "house.layer": { stays: true },
  "house.unkept": { stays: true },
  "storey.height-raised": { stays: true },
  "roof.space-uncovered": { stays: true },
  "room.polygon-slack": { stays: true },
  "room.use-mapped": { stays: true },
  "catalogue.unknown": { stays: true },
  "furnishing.wall-attachment": { stays: true },
  "run.end-lost": { stays: true },
  "run.slope-missing": { stays: true },
  "run.route-simplified": { stays: true },
  "snap.corner": { stays: true },
  "snap.t-junction": { stays: true },
  // ---- what the importer changes about what the house is, not only what it leaves out ---------------------------------------------------------------------
  "room.polygon-off": { stays: true },
  "roof.outline-rederived": { stays: true },
  "wall.height-dropped": { stays: true },
  "post.height-snapped": { stays: true },
  "wall.role-differs": { stays: true },
  "face.no-room": {},
  "stack.extended": { stays: true },
  "soft.line": {},
};

/** These changes preserve the geometry or supply a neutral representation for information the drawing did not give. */
export const HARMLESS_LOSSES: ReadonlySet<string> = new Set([
  "coordinate.rounded",
  "datum.synthetic",
  "finish.rotation-rounded",
  "fitting.number-rounded",
  "furnishing.rotation-rounded",
  "id.renamed",
  "wall.crossing",
  "wall.structure",
  "wall.synthetic-discarded",
  "window.style-default",
]);

/** Whether the importer's code is one the ledger owes. */
export const isOwedLoss = (code: string): boolean => !HARMLESS_LOSSES.has(code);
