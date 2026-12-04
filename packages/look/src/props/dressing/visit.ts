import { dressingPiece, isDressingHidden, type DressingPiece } from "../dressing-selection";
import type { PropFacts, PropRoom } from "../contracts";

export type DressingVisitor = (
  room: PropRoom | null,
  type: Parameters<typeof dressingPiece>[1],
  slot: (string | number)[],
  draw: (id: string) => void,
) => void;

/** The same placement pass can draw pieces or describe them without making geometry. */
export function dressingVisitor(facts: PropFacts, inventory?: (piece: DressingPiece & { hidden: boolean }) => void): DressingVisitor {
  return (room, type, slot, draw) => {
    const piece = dressingPiece(room?.id ?? null, type, ...slot);
    const hidden = isDressingHidden(piece, room ? room.dressing : facts.entranceDressing);
    if (inventory) inventory({ ...piece, hidden });
    else if (!hidden) draw(piece.id);
  };
}
