/** Shared library types. React-free, Node-free — safe for browser + desktop. */

export interface LibraryMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
  source?: { kind: "import" | "new" | "sample" | "migrated"; filename?: string; importedAt?: string };
  migratedFrom?: string;
  elementCount?: number;
}

export interface LibraryEntrySummary {
  id: string;
  name: string;
  updatedAtMs: number;
  bytes: number;
}

const LIBRARY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

export function validateLibraryId(id: string): string {
  if (typeof id !== "string" || !LIBRARY_ID_PATTERN.test(id)) {
    throw new Error("Library id is invalid.");
  }
  return id;
}
