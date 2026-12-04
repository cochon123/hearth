const LAST_HOUSE = "hearth.lastHouse.v1";

/** The house this window has open, kept for a reload of this tab (and, as the next tab's start, the last house anyone had open). */
export function rememberHouse(id: string): void {
  try { sessionStorage.setItem(LAST_HOUSE, id); } catch { /* private window: the library's own order opens instead */ }
  try { localStorage.setItem(LAST_HOUSE, id); } catch { /* same */ }
}

export function rememberedHouseId(): string | null {
  try { const own = sessionStorage.getItem(LAST_HOUSE); if (own) return own; } catch { /* fall through */ }
  try { return localStorage.getItem(LAST_HOUSE); } catch { return null; }
}
