/**
 * A uniform grid over a storey's walls and corners, so that "what is near this?" does not look at everything. A thing is put in every cell its
 * box touches; a query returns what is in any cell its box touches. It only narrows the candidates: the exact tests are the checks' own.
 */
export class Grid {
  private cells = new Map<number, string[]>();
  constructor(private readonly size = 40_000) {}

  private key(cx: number, cy: number): number {
    return (cx + 5_000) * 100_000 + (cy + 5_000);
  }

  insert(id: string, x0: number, y0: number, x1: number, y1: number): void {
    const a = Math.floor(Math.min(x0, x1) / this.size);
    const b = Math.floor(Math.max(x0, x1) / this.size);
    const c = Math.floor(Math.min(y0, y1) / this.size);
    const d = Math.floor(Math.max(y0, y1) / this.size);
    for (let cx = a; cx <= b; cx++) {
      for (let cy = c; cy <= d; cy++) {
        const k = this.key(cx, cy);
        const list = this.cells.get(k);
        if (list) list.push(id);
        else this.cells.set(k, [id]);
      }
    }
  }

  /** Ids in any cell the box touches, once each. */
  query(x0: number, y0: number, x1: number, y1: number): Set<string> {
    const out = new Set<string>();
    const a = Math.floor(Math.min(x0, x1) / this.size);
    const b = Math.floor(Math.max(x0, x1) / this.size);
    const c = Math.floor(Math.min(y0, y1) / this.size);
    const d = Math.floor(Math.max(y0, y1) / this.size);
    for (let cx = a; cx <= b; cx++) {
      for (let cy = c; cy <= d; cy++) {
        const list = this.cells.get(this.key(cx, cy));
        if (list) for (const id of list) out.add(id);
      }
    }
    return out;
  }
}
