"use client";

import type { UnitPhotoSlot, UnitWalkaroundPhoto } from "./types";

export const UNIT_PHOTO_DRAFT_SAVE_ERROR = "ยังเก็บรูปในเครื่องไม่ได้";

export type UnitPhotoDraftSaveStatus = "idle" | "saving" | "saved" | "error";

export type UnitPhotoDraftState = {
  status: UnitPhotoDraftSaveStatus;
  /** Slots confirmed written to device storage; only these may be marked as saved (MOB-11). */
  savedSlots: readonly UnitPhotoSlot[];
  errorMessage: string | null;
};

export const INITIAL_UNIT_PHOTO_DRAFT_STATE: UnitPhotoDraftState = {
  status: "idle",
  savedSlots: [],
  errorMessage: null,
};

const DB_NAME = "qcheck_unit_photo_drafts_v1";
const STORE_NAME = "drafts";
const DB_VERSION = 1;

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

/**
 * Loads saved walkaround photo draft for a given inspection or rework key from IndexedDB.
 */
export async function loadUnitPhotoDraft(key: string): Promise<UnitWalkaroundPhoto[]> {
  const db = await openDraftDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = req.result;
        db.close();
        resolve(Array.isArray(val) ? (val as UnitWalkaroundPhoto[]) : []);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

/**
 * Persists walkaround photo draft in IndexedDB so multi-photo drafts never exhaust localStorage (~5MB).
 */
export async function saveUnitPhotoDraft(
  key: string,
  photos: readonly UnitWalkaroundPhoto[],
): Promise<boolean> {
  const db = await openDraftDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      if (photos.length === 0) {
        store.delete(key);
      } else {
        store.put([...photos], key);
      }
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
 * Removes walkaround photo draft after successful submission or cancellation.
 */
export async function clearUnitPhotoDraft(key: string): Promise<void> {
  const db = await openDraftDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(key);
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
 * Persist walkaround photos and return confirmed draft state (docs/22 MOB-11).
 * Never marks newly captured slots as saved until storage confirms the write succeeded.
 */
export async function persistUnitPhotoDraft(
  key: string,
  photos: readonly UnitWalkaroundPhoto[],
  previousSavedSlots: readonly UnitPhotoSlot[] = [],
  writer: (draftKey: string, items: readonly UnitWalkaroundPhoto[]) => Promise<boolean> = saveUnitPhotoDraft,
): Promise<{ ok: boolean; state: UnitPhotoDraftState }> {
  let ok = false;
  try {
    ok = await writer(key, photos);
  } catch {
    ok = false;
  }

  if (ok) {
    return {
      ok: true,
      state: {
        status: photos.length > 0 ? "saved" : "idle",
        savedSlots: photos.map((photo) => photo.slot),
        errorMessage: null,
      },
    };
  }

  const currentSlotSet = new Set(photos.map((photo) => photo.slot));
  return {
    ok: false,
    state: {
      status: "error",
      savedSlots: previousSavedSlots.filter((slot) => currentSlotSet.has(slot)),
      errorMessage: UNIT_PHOTO_DRAFT_SAVE_ERROR,
    },
  };
}
