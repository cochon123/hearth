/** The journal's key-value store on the browser's IndexedDB, through `idb-keyval` (the database `hearth-journal`). Works in a window and in a worker. */
import { createStore, del, get, keys, set } from "idb-keyval";
import type { JournalKv } from "./kv-store";

export function idbJournalKv(database = "hearth-journal"): JournalKv {
  const store = createStore(database, "entries");
  return {
    keys: async () => (await keys(store)).map(String),
    get: (key) => get(key, store),
    set: (key, value) => set(key, value, store),
    del: (key) => del(key, store),
  };
}
