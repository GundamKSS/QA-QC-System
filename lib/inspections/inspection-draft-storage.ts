"use client";

import {
  emptyInspectionDraft,
  isInspectionDraftEmpty,
  parseInspectionDraft,
  pickLatestInspectionDraft,
  type InspectionDraft,
} from "./draft";

const DB_NAME = "qcheck_inspection_drafts_v1";
const STORE_NAME = "drafts";
const DB_VERSION = 1;
const LEGACY_PREFIX = "qcheck_draft_";
const DEFAULT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

type StoredDraftRecord = {
  draft: InspectionDraft;
  savedAt: number;
};

function legacyKey(id: string): string {
  return `${LEGACY_PREFIX}${id}`;
}

function openDraftDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLegacyLocalDraft(id: string): InspectionDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(legacyKey(id));
    if (!raw) return null;
    const parsed = parseInspectionDraft(raw);
    return isInspectionDraftEmpty(parsed) ? null : parsed;
  } catch {
    return null;
  }
}

function removeLegacyLocalDraft(id: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(legacyKey(id));
  } catch {
    // Ignore storage cleanup errors
  }
}

function writeLegacyLocalDraft(id: string, draft: InspectionDraft): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(legacyKey(id), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

function readIdbRecord(db: IDBDatabase, id: string): Promise<InspectionDraft | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const val = req.result as StoredDraftRecord | InspectionDraft | undefined;
        db.close();
        if (!val || typeof val !== "object") {
          resolve(null);
          return;
        }
        const rawDraft = "draft" in val && val.draft ? val.draft : val;
        const parsed = parseInspectionDraft(JSON.stringify(rawDraft));
        resolve(isInspectionDraftEmpty(parsed) ? null : parsed);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

function writeIdbRecord(db: IDBDatabase, id: string, draft: InspectionDraft): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const record: StoredDraftRecord = { draft, savedAt: Date.now() };
      store.put(record, id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

/**
 * Loads the local inspection draft from IndexedDB, automatically migrating any
 * legacy localStorage draft (qcheck_draft_<id>) into IndexedDB and freeing localStorage.
 */
export async function loadInspectionDraft(id: string): Promise<InspectionDraft> {
  const legacy = readLegacyLocalDraft(id);
  const db = await openDraftDb();
  if (!db) {
    return legacy ?? emptyInspectionDraft();
  }

  const idbDraft = await readIdbRecord(db, id);
  if (!legacy) {
    return idbDraft ?? emptyInspectionDraft();
  }

  const winner = idbDraft ? pickLatestInspectionDraft(idbDraft, legacy) : legacy;
  const migrated = await saveInspectionDraft(id, winner);
  if (migrated) {
    removeLegacyLocalDraft(id);
  }
  return winner;
}

/**
 * Persists an inspection draft to IndexedDB (with fallback to localStorage only
 * if IndexedDB is unavailable). Removes any legacy localStorage copy on success.
 */
export async function saveInspectionDraft(id: string, draft: InspectionDraft): Promise<boolean> {
  const db = await openDraftDb();
  if (db) {
    const ok = await writeIdbRecord(db, id, draft);
    if (ok) {
      removeLegacyLocalDraft(id);
      return true;
    }
  }
  return writeLegacyLocalDraft(id, draft);
}

/**
 * Removes the inspection draft from both IndexedDB and legacy localStorage.
 */
export async function clearInspectionDraft(id: string): Promise<void> {
  removeLegacyLocalDraft(id);
  const db = await openDraftDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Best-effort cleanup of stale IndexedDB drafts older than `maxAgeMs` (default 14 days).
 */
export async function pruneExpiredInspectionDrafts(maxAgeMs: number = DEFAULT_MAX_AGE_MS): Promise<void> {
  const db = await openDraftDb();
  if (!db) return;
  const cutoff = Date.now() - maxAgeMs;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const val = cursor.value as StoredDraftRecord | undefined;
        if (val && typeof val.savedAt === "number" && val.savedAt < cutoff) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
