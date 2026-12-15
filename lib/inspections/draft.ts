import { readOverviewVideo } from "@/lib/inspections/overview-rules";
import type { InspectionVideo } from "@/lib/inspections/types";
import { isItemDone, normalizeUnitPhotos } from "@/lib/inspections/rules";
import type { InspectionItem, ItemAnswer, UnitWalkaroundPhoto } from "@/lib/inspections/types";

export type DraftCheckChoice = "PASS" | "NG" | "NA";
export type InspectionDraft = {
  version: 2;
  answers: Record<number, ItemAnswer>;
  checksByItem: Record<number, Record<string, DraftCheckChoice>>;
  currentItemId: number | null;
  confirmedItemIds: number[];
  overviewVideo?: InspectionVideo | null;
  updatedAt?: string;
};

export type StoredInspectionDraft = {
  draft: InspectionDraft;
  unitPhotos?: UnitWalkaroundPhoto[];
  updatedAt: string;
};

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function emptyInspectionDraft(): InspectionDraft {
  return { version: 2, answers: {}, checksByItem: {}, currentItemId: null, confirmedItemIds: [] };
}

export function isInspectionDraftEmpty(draft: InspectionDraft | null | undefined): boolean {
  if (!draft) return true;
  return (
    Object.keys(draft.answers).length === 0 &&
    Object.keys(draft.checksByItem).length === 0 &&
    draft.confirmedItemIds.length === 0 &&
    draft.currentItemId == null
  );
}

/** Keep legacy answers, but never infer a user's explicit confirmation from completion. */
export function parseInspectionDraft(raw: string): InspectionDraft {
  const draft = emptyInspectionDraft();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!record(parsed)) return draft;
    const source = parsed.version === 2 ? parsed.answers : parsed;
    if (record(source)) {
      for (const [key, answer] of Object.entries(source)) {
        if (Number.isSafeInteger(Number(key)) && record(answer)) draft.answers[Number(key)] = answer as ItemAnswer;
      }
    }
    if (parsed.version !== 2) return draft;
    if ("overviewVideo" in parsed) draft.overviewVideo = readOverviewVideo(parsed.overviewVideo);
    if (Number.isSafeInteger(parsed.currentItemId)) draft.currentItemId = parsed.currentItemId as number;
    if (Array.isArray(parsed.confirmedItemIds)) {
      draft.confirmedItemIds = parsed.confirmedItemIds.filter((id): id is number => Number.isSafeInteger(id));
    }
    if (record(parsed.checksByItem)) {
      for (const [key, checks] of Object.entries(parsed.checksByItem)) {
        if (!Number.isSafeInteger(Number(key)) || !record(checks)) continue;
        draft.checksByItem[Number(key)] = {};
        for (const [row, choice] of Object.entries(checks)) {
          if (choice === "PASS" || choice === "NG" || choice === "NA") draft.checksByItem[Number(key)][row] = choice;
        }
      }
    }
    if (typeof parsed.updatedAt === "string" && parsed.updatedAt.trim() && !Number.isNaN(Date.parse(parsed.updatedAt))) {
      draft.updatedAt = parsed.updatedAt;
    }
  } catch {
    // A damaged draft must not prevent opening the inspection.
  }
  return draft;
}

/** Parse and sanitize a server-persisted draft envelope ({ draft, unitPhotos, updatedAt }). */
export function parseStoredInspectionDraft(raw: unknown): StoredInspectionDraft | null {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!record(parsed)) return null;

  const draftSource = record(parsed.draft) ? parsed.draft : parsed.version === 2 ? parsed : null;
  if (!draftSource) return null;

  const draft = parseInspectionDraft(JSON.stringify(draftSource));
  const unitPhotos = normalizeUnitPhotos(parsed.unitPhotos);
  const rawUpdatedAt =
    typeof parsed.updatedAt === "string" && !Number.isNaN(Date.parse(parsed.updatedAt))
      ? parsed.updatedAt
      : draft.updatedAt && !Number.isNaN(Date.parse(draft.updatedAt))
        ? draft.updatedAt
        : new Date().toISOString();

  if (isInspectionDraftEmpty(draft) && unitPhotos.length === 0) {
    return null;
  }

  return {
    draft: { ...draft, updatedAt: rawUpdatedAt },
    unitPhotos,
    updatedAt: rawUpdatedAt,
  };
}

/**
 * Pick the most recent / complete draft between local device storage and the server draft.
 * Enables seamless cross-device resume (e.g. phone -> PC) without overwriting newer offline edits.
 */
export function pickLatestInspectionDraft(
  local: InspectionDraft,
  server: InspectionDraft | null | undefined,
): InspectionDraft {
  if (!server || isInspectionDraftEmpty(server)) return local;
  if (isInspectionDraftEmpty(local)) return server;

  const localTime = local.updatedAt ? Date.parse(local.updatedAt) : Number.NaN;
  const serverTime = server.updatedAt ? Date.parse(server.updatedAt) : Number.NaN;
  const hasLocalTime = !Number.isNaN(localTime);
  const hasServerTime = !Number.isNaN(serverTime);

  if (hasLocalTime && hasServerTime) {
    return serverTime >= localTime ? server : local;
  }
  if (hasServerTime && !hasLocalTime) {
    const serverConfirmed = server.confirmedItemIds.length;
    const localConfirmed = local.confirmedItemIds.length;
    const serverAnswers = Object.keys(server.answers).length;
    const localAnswers = Object.keys(local.answers).length;
    if (serverConfirmed >= localConfirmed && serverAnswers >= localAnswers) {
      return server;
    }
    return local;
  }
  if (hasLocalTime && !hasServerTime) {
    return local;
  }

  if (server.confirmedItemIds.length !== local.confirmedItemIds.length) {
    return server.confirmedItemIds.length > local.confirmedItemIds.length ? server : local;
  }
  if (Object.keys(server.answers).length !== Object.keys(local.answers).length) {
    return Object.keys(server.answers).length > Object.keys(local.answers).length ? server : local;
  }
  return server;
}

export function confirmedDraftIndex(items: readonly InspectionItem[], draft: InspectionDraft): number {
  const confirmed = new Set(draft.confirmedItemIds);
  const firstPending = items.findIndex((item) => !confirmed.has(item.id) || !isItemDone(item, draft.answers[item.id]));
  return firstPending < 0 ? Math.max(0, items.length - 1) : firstPending;
}

export function resumeDraftIndex(items: readonly InspectionItem[], draft: InspectionDraft): number {
  const requested = items.findIndex((item) => item.id === draft.currentItemId);
  const unlocked = confirmedDraftIndex(items, draft);
  return requested < 0 ? unlocked : Math.min(requested, unlocked);
}
