import { describe, expect, it } from "vitest";
import type { InspectionDraft } from "@/lib/inspections/draft";
import {
  computeTemplateDiff,
  matchItemDefects,
  matchTemplateItems,
  migrateInspectionDraftToTemplate,
  templateDefectRowKey,
} from "@/lib/inspections/template-sync";
import type { InspectionItem, InspectionTemplateData, SelectedDefect } from "@/lib/inspections/types";

function makeItem(id: number, seq: number, topicCode: string | null, title: string): InspectionItem {
  return {
    id,
    seq,
    topicCode,
    title,
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
  };
}

function makeDefect(
  itemDefectId: number,
  defectId: number,
  code: string,
  nameTh: string,
  part: string | null = null,
): SelectedDefect {
  return {
    itemDefectId,
    defectId,
    code,
    nameTh,
    part,
    severity: "MAJOR",
    disposition: "REWORK",
  };
}

function makeTemplate(
  items: InspectionItem[],
  itemDefects: Record<number, SelectedDefect[]>,
): Pick<InspectionTemplateData, "items" | "itemDefects"> {
  return { items, itemDefects };
}

describe("template-sync: matching, diffing, and draft migration", () => {
  it("preserves checked PASS/NG/NA, NG photos, measuredValue, and notes when Head QC adds a new defect mid-inspection", () => {
    const oldItem1 = makeItem(10, 1, "T1", "Test1");
    const oldItem2 = makeItem(11, 2, "T2", "Test2");
    const oldD1 = makeDefect(101, 1, "DEF01", "รอยถลอก", "ถังลม");
    const oldD2 = makeDefect(102, 2, "DEF02", "น็อตหลวม", "หัวปั๊ม");

    // v2 generates brand-new item IDs and itemDefectIds, and adds a 3rd defect (defectId=3) to Test1
    const newItem1 = makeItem(20, 1, "T1", "Test1");
    const newItem2 = makeItem(21, 2, "T2", "Test2");
    const newD1 = makeDefect(201, 1, "DEF01", "รอยถลอก", "ถังลม");
    const newD2 = makeDefect(202, 2, "DEF02", "น็อตหลวม", "หัวปั๊ม");
    const newD3 = makeDefect(203, 3, "DEF03", "รั่วซึมข้อต่อ", "วาล์ว");

    const oldTpl = makeTemplate([oldItem1, oldItem2], {
      10: [oldD1, oldD2],
      11: [],
    });
    const newTpl = makeTemplate([newItem1, newItem2], {
      20: [newD1, newD2, newD3],
      21: [],
    });

    const draft: InspectionDraft = {
      version: 2,
      currentItemId: 10,
      confirmedItemIds: [10],
      checksByItem: {
        10: {
          [templateDefectRowKey(oldD1, 0)]: "PASS",
          [templateDefectRowKey(oldD2, 1)]: "NG",
        },
      },
      answers: {
        10: {
          status: "FAIL",
          remark: "พบน็อตหลวมตรงหัวปั๊ม",
          defectVideos: [{ uri: "row.webm", durationSeconds: 3, defectId: 2, itemDefectId: 102, part: "หัวปั๊ม" }],
          defects: [
            {
              ...oldD2,
              measuredValue: "12 Nm",
              causeTag: "SUPPLIER",
              locationNote: "ฝั่งซ้าย",
              photos: [
                {
                  id: "p1",
                  uri: "data:image/jpeg;base64,abc",
                  timestamp: "2026-12-10T10:00:00Z",
                  defectId: 2,
                  itemDefectId: 102,
                  part: "หัวปั๊ม",
                },
              ],
            },
          ],
          photos: [
            {
              id: "p1",
              uri: "data:image/jpeg;base64,abc",
              timestamp: "2026-12-10T10:00:00Z",
              defectId: 2,
              itemDefectId: 102,
              part: "หัวปั๊ม",
            },
          ],
        },
      },
      updatedAt: "2026-12-10T10:00:00Z",
    };

    const result = migrateInspectionDraftToTemplate(oldTpl, newTpl, draft, "2026-12-10T10:05:00Z");

    expect(result.diff).toEqual({
      addedItemCount: 0,
      removedItemCount: 0,
      addedDefectCount: 1,
      removedDefectCount: 0,
      affectedStepSeqs: [1],
    });
    expect(result.preservedItemCount).toBe(1);
    expect(result.nextCurrentIndex).toBe(0);
    expect(result.draft.currentItemId).toBe(20);
    // Step 1 was confirmed before, now has 1 new unchecked defect -> reopened!
    expect(result.draft.confirmedItemIds).toEqual([]);
    expect(result.reopenedStepSeqs).toEqual([1]);

    // Existing checks mapped to new itemDefectId keys; new defect 203 is unchecked
    expect(result.draft.checksByItem[20]).toEqual({
      "id:201": "PASS",
      "id:202": "NG",
    });
    expect(result.draft.checksByItem[20]["id:203"]).toBeUndefined();

    // Existing NG finding + photo migrated to new itemDefectId 202, preserving metadata
    const ans = result.draft.answers[20];
    expect(ans.defectVideos).toEqual([{ uri: "row.webm", durationSeconds: 3, defectId: 2, itemDefectId: 202, part: "หัวปั๊ม" }]);
    expect(ans.status).toBeNull(); // pending until inspector ticks the newly added defect
    expect(ans.remark).toBe("พบน็อตหลวมตรงหัวปั๊ม");
    expect(ans.defects).toHaveLength(1);
    expect(ans.defects?.[0]).toMatchObject({
      itemDefectId: 202,
      defectId: 2,
      measuredValue: "12 Nm",
      causeTag: "SUPPLIER",
      locationNote: "ฝั่งซ้าย",
    });
    expect(ans.defects?.[0].photos?.[0].itemDefectId).toBe(202);
    expect(ans.photos?.[0].itemDefectId).toBe(202);
  });

  it("keeps unchanged confirmed steps confirmed while reopening only steps with new defects", () => {
    const old1 = makeItem(1, 1, "T1", "Step 1");
    const old2 = makeItem(2, 2, "T2", "Step 2");
    const new1 = makeItem(11, 1, "T1", "Step 1");
    const new2 = makeItem(12, 2, "T2", "Step 2");

    const oldTpl = makeTemplate([old1, old2], {
      1: [makeDefect(100, 1, "D1", "Defect 1")],
      2: [makeDefect(200, 2, "D2", "Defect 2")],
    });
    const newTpl = makeTemplate([new1, new2], {
      11: [makeDefect(1100, 1, "D1", "Defect 1")],
      12: [makeDefect(1200, 2, "D2", "Defect 2"), makeDefect(1201, 3, "D3", "New Defect 3")],
    });

    const draft: InspectionDraft = {
      version: 2,
      currentItemId: 2,
      confirmedItemIds: [1, 2],
      checksByItem: {
        1: { "id:100": "PASS" },
        2: { "id:200": "PASS" },
      },
      answers: {
        1: { status: "NORMAL" },
        2: { status: "NORMAL" },
      },
    };

    const result = migrateInspectionDraftToTemplate(oldTpl, newTpl, draft);
    expect(result.draft.confirmedItemIds).toEqual([11]);
    expect(result.draft.answers[11].status).toBe("NORMAL");
    expect(result.draft.answers[12].status).toBeNull();
    expect(result.reopenedStepSeqs).toEqual([2]);
    expect(result.nextCurrentIndex).toBe(1);
  });

  it("does NOT transfer answers onto a newly inserted step at seq 1", () => {
    const oldItems = [makeItem(1, 1, "CHK-01", "ตรวจถังลม")];
    const newItems = [
      makeItem(10, 1, "CHK-NEW", "ตรวจเอกสารเปิดงาน"),
      makeItem(11, 2, "CHK-01", "ตรวจถังลม"),
    ];

    const matches = matchTemplateItems(oldItems, newItems);
    expect(matches.get(1)?.id).toBe(11);

    const oldTpl = makeTemplate(oldItems, { 1: [] });
    const newTpl = makeTemplate(newItems, { 10: [], 11: [] });
    const draft: InspectionDraft = {
      version: 2,
      currentItemId: 1,
      confirmedItemIds: [1],
      checksByItem: {},
      answers: { 1: { status: "NORMAL" } },
    };

    const migrated = migrateInspectionDraftToTemplate(oldTpl, newTpl, draft);
    expect(migrated.draft.answers[10]).toBeUndefined();
    expect(migrated.draft.answers[11]).toEqual({ status: "NORMAL" });
    expect(migrated.draft.confirmedItemIds).toEqual([11]);
    expect(migrated.diff.addedItemCount).toBe(1);
    expect(migrated.diff.affectedStepSeqs).toEqual([1]);
  });

  it("derives old defect checks from legacy answers when checksByItem was absent, leaving new defects unchecked", () => {
    const oldItem = makeItem(1, 1, "T1", "หัวข้อ 1");
    const newItem = makeItem(2, 1, "T1", "หัวข้อ 1");
    const oldTpl = makeTemplate([oldItem], {
      1: [makeDefect(10, 1, "D1", "สีถลอก")],
    });
    const newTpl = makeTemplate([newItem], {
      2: [makeDefect(20, 1, "D1", "สีถลอก"), makeDefect(21, 2, "D2", "บุบ")],
    });

    const draft: InspectionDraft = {
      version: 2,
      currentItemId: 1,
      confirmedItemIds: [1],
      checksByItem: {},
      answers: { 1: { status: "NORMAL" } },
    };

    const migrated = migrateInspectionDraftToTemplate(oldTpl, newTpl, draft);
    expect(migrated.draft.checksByItem[2]).toEqual({ "id:20": "PASS" });
    expect(migrated.draft.answers[2].status).toBeNull();
    expect(migrated.reopenedStepSeqs).toEqual([1]);
  });

  it("matches renamed part on unique defectId and computes diffs accurately", () => {
    const oldDefects = [makeDefect(10, 5, "D5", "รั่วซึม", "ข้อต่อ A")];
    const newDefects = [
      makeDefect(20, 5, "D5", "รั่วซึม", "ข้อต่อ A (ปรับชื่อ)"),
      makeDefect(21, 6, "D6", "แตกร้าว", "ฝาครอบ"),
    ];
    const matches = matchItemDefects(oldDefects, newDefects);
    expect(matches).toHaveLength(1);
    expect(matches[0].newDefect.itemDefectId).toBe(20);

    const diff = computeTemplateDiff(
      makeTemplate([makeItem(1, 1, null, "หัวข้อเดียวกัน")], { 1: oldDefects }),
      makeTemplate([makeItem(2, 1, null, "หัวข้อเดียวกัน")], { 2: newDefects }),
    );
    expect(diff).toEqual({
      addedItemCount: 0,
      removedItemCount: 0,
      addedDefectCount: 1,
      removedDefectCount: 0,
      affectedStepSeqs: [1],
    });
  });
});
