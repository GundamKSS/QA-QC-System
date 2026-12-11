import { describe, expect, it } from "vitest";
import {
  confirmedDraftIndex,
  emptyInspectionDraft,
  isInspectionDraftEmpty,
  parseInspectionDraft,
  parseStoredInspectionDraft,
  pickLatestInspectionDraft,
  resumeDraftIndex,
} from "@/lib/inspections/draft";
import type { InspectionItem, ItemAnswer } from "@/lib/inspections/types";

const items: InspectionItem[] = [11, 22, 33].map((id, index) => ({
  id, seq: index + 1, title: `หัวข้อ ${index + 1}`, topicCode: null,
  inputType: "PASS_FAIL", isRequired: true, videoRule: "NONE",
}));

describe("inspection draft resume", () => {
  it("keeps a completed but unconfirmed topic selected after serialization", () => {
    const draft = { ...emptyInspectionDraft(), currentItemId: 11, answers: { 11: { status: "NORMAL" as const } } };
    const restored = parseInspectionDraft(JSON.stringify(draft));
    expect(confirmedDraftIndex(items, restored)).toBe(0);
    expect(resumeDraftIndex(items, restored)).toBe(0);
  });

  it("resumes the next topic only after explicit confirmation", () => {
    const restored = parseInspectionDraft(JSON.stringify({
      ...emptyInspectionDraft(), currentItemId: 22, confirmedItemIds: [11],
      answers: { 11: { status: "NORMAL" }, 22: { status: "NA" } },
    }));
    expect(resumeDraftIndex(items, restored)).toBe(1);
    expect(confirmedDraftIndex(items, restored)).toBe(1);
  });

  it("preserves mixed choices, unchecked rows, and all defect evidence and values", () => {
    const answer: ItemAnswer = {
      status: "FAIL", value: "stop=10 | start=8", remark: "รอยบริเวณฝาครอบ",
      photos: [{ uri: "data:image/png;base64,test", timestamp: "2026-11-24T07:00:00Z" }],
      video: { uri: "data:video/mp4;base64,test", durationSeconds: 5 },
      defects: [{ defectId: 1, itemDefectId: 101, code: "D1", nameTh: "รอยแตก", severity: "MAJOR", disposition: "REWORK", measuredValue: "12", photos: [{ uri: "data:image/png;base64,test", timestamp: "2026-11-24T07:00:00Z" }] }],
    };
    const draft = { ...emptyInspectionDraft(), currentItemId: 11, answers: { 11: answer }, checksByItem: { 11: { "id:101": "NG" as const, "id:102": "NA" as const, "id:103": "PASS" as const } } };
    const restored = parseInspectionDraft(JSON.stringify(draft));
    expect(restored).toEqual(draft);
    expect(restored.checksByItem[11]["id:104"]).toBeUndefined();
  });

  it("allows resuming a previously selected earlier topic", () => {
    const draft = { ...emptyInspectionDraft(), currentItemId: 11, confirmedItemIds: [11, 22], answers: { 11: { status: "NORMAL" as const }, 22: { status: "NORMAL" as const } } };
    expect(resumeDraftIndex(items, draft)).toBe(0);
  });

  it("does not unlock later topics when earlier confirmation or evidence is missing", () => {
    const draft = { ...emptyInspectionDraft(), currentItemId: 33, confirmedItemIds: [11, 22], answers: { 11: { status: "FAIL" as const, defects: [] }, 22: { status: "NORMAL" as const } } };
    expect(resumeDraftIndex(items, draft)).toBe(0);
  });

  it("retains legacy answers without guessing confirmation history", () => {
    const restored = parseInspectionDraft(JSON.stringify({ 11: { status: "NORMAL", remark: "เดิม" } }));
    expect(restored.answers[11].remark).toBe("เดิม");
    expect(restored.confirmedItemIds).toEqual([]);
    expect(resumeDraftIndex(items, restored)).toBe(0);
  });

  it.each(["broken", "[]", "null", '{"version":2,"answers":null,"checksByItem":[]}'])("opens safely with damaged draft %s", (raw) => {
    expect(parseInspectionDraft(raw)).toEqual(emptyInspectionDraft());
  });

  it("picks server draft when opening on a new device with empty localStorage (phone -> PC)", () => {
    const local = emptyInspectionDraft();
    const server = {
      ...emptyInspectionDraft(),
      currentItemId: 33,
      confirmedItemIds: [11, 22],
      answers: { 11: { status: "NORMAL" as const }, 22: { status: "NORMAL" as const } },
      updatedAt: "2026-12-08T10:00:00.000Z",
    };
    expect(isInspectionDraftEmpty(local)).toBe(true);
    expect(isInspectionDraftEmpty(server)).toBe(false);
    expect(pickLatestInspectionDraft(local, server)).toEqual(server);
    expect(resumeDraftIndex(items, pickLatestInspectionDraft(local, server))).toBe(2);
  });

  it("picks whichever draft has the newer updatedAt timestamp across devices", () => {
    const olderPhone = {
      ...emptyInspectionDraft(),
      currentItemId: 22,
      confirmedItemIds: [11],
      answers: { 11: { status: "NORMAL" as const } },
      updatedAt: "2026-12-08T10:00:00.000Z",
    };
    const newerPc = {
      ...emptyInspectionDraft(),
      currentItemId: 33,
      confirmedItemIds: [11, 22],
      answers: { 11: { status: "NORMAL" as const }, 22: { status: "NORMAL" as const } },
      updatedAt: "2026-12-08T10:05:00.000Z",
    };
    expect(pickLatestInspectionDraft(olderPhone, newerPc)).toEqual(newerPc);
    expect(pickLatestInspectionDraft(newerPc, olderPhone)).toEqual(newerPc);
  });

  it("parses stored draft envelopes including unitPhotos and updatedAt", () => {
    const raw = JSON.stringify({
      draft: {
        version: 2,
        currentItemId: 22,
        confirmedItemIds: [11],
        answers: { 11: { status: "NORMAL" } },
        checksByItem: { 11: { "id:1": "PASS" } },
      },
      unitPhotos: [
        { slot: "FRONT", label: "ด้านหน้า", uri: "data:image/jpeg;base64,abc", timestamp: "2026-12-08T10:00:00.000Z" },
      ],
      updatedAt: "2026-12-08T10:01:00.000Z",
    });
    const parsed = parseStoredInspectionDraft(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.updatedAt).toBe("2026-12-08T10:01:00.000Z");
    expect(parsed?.draft.confirmedItemIds).toEqual([11]);
    expect(parsed?.unitPhotos).toHaveLength(1);
    expect(parsed?.unitPhotos?.[0].slot).toBe("FRONT");
  });
});
