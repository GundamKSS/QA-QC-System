import { isItemDone } from "@/lib/inspections/rules";
import type { InspectionItem, ItemAnswer } from "@/lib/inspections/types";

export type DraftCheckChoice = "PASS" | "NG" | "NA";
export type InspectionDraft = {
  version: 2;
  answers: Record<number, ItemAnswer>;
  checksByItem: Record<number, Record<string, DraftCheckChoice>>;
  currentItemId: number | null;
  confirmedItemIds: number[];
};

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function emptyInspectionDraft(): InspectionDraft {
  return { version: 2, answers: {}, checksByItem: {}, currentItemId: null, confirmedItemIds: [] };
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
  } catch {
    // A damaged draft must not prevent opening the inspection.
  }
  return draft;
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
