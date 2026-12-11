import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TopicDefectChecklist } from "@/components/inspections/TopicDefectChecklist";
import { isItemDone, stepAdvanceBlockReason } from "@/lib/inspections/rules";
import { emptyInspectionDraft, parseStoredInspectionDraft, pickLatestInspectionDraft, resumeDraftIndex } from "@/lib/inspections/draft";
import type { InspectionItem, SelectedDefect } from "@/lib/inspections/types";

const item: InspectionItem = { id: 29, seq: 13, title: "13.การทำงานของปั๊มลม", topicCode: null, inputType: "NUMBER", isRequired: true, videoRule: "NONE" };
const defects: SelectedDefect[] = Array.from({ length: 6 }, (_, index) => ({
  defectId: index + 1, itemDefectId: index + 101, code: `DEF${index}`, nameTh: `อาการ ${index}`, severity: "MAJOR", disposition: "REWORK",
}));
const checks = Object.fromEntries(defects.map((defect) => [`id:${defect.itemDefectId}`, "PASS" as const]));

describe("topic 13 numeric value and cross-device resume", () => {
  it("renders a required numeric input even when all six defect checks pass", () => {
    const html = renderToStaticMarkup(createElement(TopicDefectChecklist, {
      item, answer: { status: "NORMAL" }, availableDefects: defects, checks, onChecksChange: () => {},
    }));
    expect(html).toContain('id="topic-num-29"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("กรุณากรอกค่าตัวเลขก่อนยืนยันหัวข้อนี้");
    expect(stepAdvanceBlockReason(item, { status: "NORMAL" })).not.toBeNull();
    expect(stepAdvanceBlockReason(item, { status: "NORMAL", value: "8.5" })).toBeNull();
    expect(isItemDone(item, { status: "NORMAL", value: "invalid" })).toBe(false);
    expect(isItemDone(item, { status: "NA" })).toBe(true);
  });

  it("restores all twelve confirmations and topic 13 choices and value on a new device", () => {
    const items: InspectionItem[] = Array.from({ length: 12 }, (_, index) => ({ ...item, id: 17 + index, seq: index + 1, inputType: "PASS_FAIL" }));
    items.push(item, { ...item, id: 30, seq: 14 });
    const draft = {
      ...emptyInspectionDraft(), currentItemId: 29, confirmedItemIds: items.slice(0, 12).map((topic) => topic.id),
      answers: { ...Object.fromEntries(items.slice(0, 12).map((topic) => [topic.id, { status: "NORMAL" as const }])), 29: { status: "NORMAL" as const, value: "8.5" } },
      checksByItem: { 29: checks },
    };
    const server = parseStoredInspectionDraft(JSON.stringify({ draft, updatedAt: "2026-12-09T03:00:00Z" }));
    const restored = pickLatestInspectionDraft(emptyInspectionDraft(), server?.draft);
    expect(resumeDraftIndex(items, restored)).toBe(12);
    expect(restored.answers[29].value).toBe("8.5");
    expect(restored.checksByItem[29]).toEqual(checks);
    expect(stepAdvanceBlockReason(item, restored.answers[29])).toBeNull();
    expect(resumeDraftIndex(items, { ...restored, currentItemId: 30, confirmedItemIds: [...restored.confirmedItemIds, 29] })).toBe(13);
  });
});
