import { describe, expect, it } from "vitest";
import {
  cancelUnitClaim,
  claimUnitInspection,
  loadInspectionTemplate,
  loadWorkOrderQuota,
  submitUnitInspection,
} from "@/lib/inspections/service";
import { createMemoryInspectionStore } from "@/lib/inspections/store";
import type { InspectionItem, UnitWalkaroundPhoto } from "@/lib/inspections/types";

const fullUnitPhotos: UnitWalkaroundPhoto[] = [
  { slot: "FRONT", label: "ด้านหน้า", uri: "data:image/jpeg;base64,f1", timestamp: "2026-11-24T08:00:00.000Z" },
  { slot: "BACK", label: "ด้านหลัง", uri: "data:image/jpeg;base64,b1", timestamp: "2026-11-24T08:01:00.000Z" },
  { slot: "LEFT", label: "ด้านซ้าย", uri: "data:image/jpeg;base64,l1", timestamp: "2026-11-24T08:02:00.000Z" },
  { slot: "RIGHT", label: "ด้านขวา", uri: "data:image/jpeg;base64,r1", timestamp: "2026-11-24T08:03:00.000Z" },
  { slot: "EXTRA_1", label: "เนมเพลท", uri: "data:image/jpeg;base64,e1", timestamp: "2026-11-24T08:04:00.000Z" },
];

describe("inspections service", () => {
  const sampleItems: InspectionItem[] = [
    {
      id: 1,
      seq: 1,
      topicCode: "CHK-01",
      title: "ระดับน้ำมันเครื่อง",
      inputType: "PASS_FAIL",
      isRequired: true,
      videoRule: "NONE",
    },
    {
      id: 2,
      seq: 2,
      topicCode: "CHK-02",
      title: "เสียงและการสั่นสะเทือน",
      inputType: "PASS_FAIL",
      isRequired: true,
      videoRule: "ON_FAIL",
    },
  ];

  it("loads inspection template and quota", async () => {
    const store = createMemoryInspectionStore();
    store.seedTemplate(100, "QC", sampleItems);
    store.seedWorkOrder({
      id: "WO-001",
      planId: 100,
      woNo: "WO-2611-0001",
      qtyNeed: 10,
      qtyDone: 2,
    });

    const template = await loadInspectionTemplate(store, 100, "QC");
    expect(template).not.toBeNull();
    expect(template?.items).toHaveLength(2);

    const quota = await loadWorkOrderQuota(store, "WO-001");
    expect(quota).not.toBeNull();
    expect(quota?.qtyNeed).toBe(10);
    expect(quota?.qtyDone).toBe(2);
    expect(quota?.remaining).toBe(8);
    expect(quota?.activeClaims).toHaveLength(0);
  });

  it("lets Dev claim and resume a unit with normal quota and ownership rules", async () => {
    const store = createMemoryInspectionStore();
    store.seedTemplate(100, "QC", sampleItems);
    store.seedWorkOrder({
      id: "WO-001",
      planId: 100,
      woNo: "WO-2611-0001",
      qtyNeed: 2,
      qtyDone: 0,
    });

    const ctxA = { actorId: "2", actorName: "dev gundam" };
    const ctxB = { actorId: "USER-B", actorName: "Inspector B" };

    // 1. Inspector A claims unit 1
    const claim1 = await claimUnitInspection(
      store,
      {
        planId: 100,
        workOrderId: "WO-001",
        serialPump: "SN-2611-001",
      },
      ctxA,
    );
    expect(claim1.kind).toBe("claimed");
    if (claim1.kind === "claimed") {
      expect(claim1.quota.remaining).toBe(1); // 2 need - 0 done - 1 claimed = 1 remaining
      expect(claim1.quota.activeClaims).toHaveLength(1);
      expect(claim1.inspection.inspectorId).toBe(ctxA.actorId);
      expect(claim1.inspection.serialPump).toBe("SN-2611-001");
    }

    // 2. Inspector A calls claim again with same serial -> resumes claim
    const resume = await claimUnitInspection(
      store,
      {
        planId: 100,
        workOrderId: "WO-001",
        serialPump: "SN-2611-001",
      },
      ctxA,
    );
    expect(resume.kind).toBe("resumed");

    // 3. Inspector B tries to claim the same serial -> conflict
    const collision = await claimUnitInspection(
      store,
      {
        planId: 100,
        workOrderId: "WO-001",
        serialPump: "SN-2611-001",
      },
      ctxB,
    );
    expect(collision.kind).toBe("claimed_by_other");
    if (collision.kind === "claimed_by_other") {
      expect(collision.inspectorName).toBe(ctxA.actorName);
      expect(collision.quota).toMatchObject({ remaining: 1, inProgress: 1, activeClaims: [{ inspectorName: ctxA.actorName }] });
    }

    // 4. Inspector B claims unit 2 -> remaining becomes 0
    const claim2 = await claimUnitInspection(
      store,
      {
        planId: 100,
        workOrderId: "WO-001",
        serialPump: "SN-2611-002",
      },
      ctxB,
    );
    expect(claim2.kind).toBe("claimed");
    if (claim2.kind === "claimed") {
      expect(claim2.quota.remaining).toBe(0);
    }

    // 5. Inspector A tries to claim unit 3 -> quota full
    const claim3 = await claimUnitInspection(
      store,
      {
        planId: 100,
        workOrderId: "WO-001",
        serialPump: "SN-2611-003",
      },
      ctxA,
    );
    expect(claim3.kind).toBe("quota_full");
  });

  it("handles cancelling a claim and restoring quota", async () => {
    const store = createMemoryInspectionStore();
    store.seedTemplate(100, "QC", sampleItems);
    store.seedWorkOrder({
      id: "WO-001",
      planId: 100,
      woNo: "WO-2611-0001",
      qtyNeed: 5,
      qtyDone: 0,
    });

    const ctxA = { actorId: "USER-A", actorName: "Inspector A" };
    const ctxB = { actorId: "USER-B", actorName: "Inspector B" };

    const claim = await claimUnitInspection(
      store,
      {
        planId: 100,
        workOrderId: "WO-001",
        serialPump: "SN-001",
      },
      ctxA,
    );
    expect(claim.kind).toBe("claimed");
    const inspId = (claim as { inspection: { id: string } }).inspection.id;

    // Another inspector cannot cancel Inspector A's claim
    const cancelByOther = await cancelUnitClaim(store, inspId, ctxB);
    expect(cancelByOther).toBe(false);

    // Inspector A cancels their own claim
    const cancelSuccess = await cancelUnitClaim(store, inspId, ctxA);
    expect(cancelSuccess).toBe(true);

    // Quota should be restored
    const quota = await loadWorkOrderQuota(store, "WO-001");
    expect(quota?.remaining).toBe(5);
    expect(quota?.activeClaims).toHaveLength(0);
  });

  it("validates required answers and enforces BR-04 result evaluation", async () => {
    const store = createMemoryInspectionStore();
    store.seedTemplate(100, "QC", sampleItems);
    store.seedWorkOrder({
      id: "WO-001",
      planId: 100,
      woNo: "WO-2611-0001",
      qtyNeed: 2,
      qtyDone: 0,
    });

    const ctx = { actorId: "USER-A", actorName: "Inspector A" };
    const claim = await claimUnitInspection(
      store,
      {
        planId: 100,
        workOrderId: "WO-001",
        serialPump: "SN-001",
      },
      ctx,
    );
    const inspId = (claim as { inspection: { id: string } }).inspection.id;

    // 1. Submit incomplete answers
    const submitIncomplete = await submitUnitInspection(
      store,
      {
        inspectionId: inspId,
        workOrderId: "WO-001",
        planId: 100,
        answers: {
          1: { status: "NORMAL" },
        },
      },
      ctx,
    );
    expect(submitIncomplete.kind).toBe("incomplete");

    // 2. Submit NOT_PASSED without a decision -> requires decision
    const submitNoDecision = await submitUnitInspection(
      store,
      {
        inspectionId: inspId,
        workOrderId: "WO-001",
        planId: 100,
        answers: {
          1: { status: "NORMAL" },
          2: {
            status: "FAIL",
            defects: [
              {
                defectId: 99,
                code: "CRIT_DEF",
                nameTh: "เสื้อสูบแตก",
                severity: "CRITICAL",
                disposition: "REJECT",
              },
            ],
            photos: [{ uri: "photo1.jpg", timestamp: new Date().toISOString() }],
            video: { uri: "vid1.mp4", durationSeconds: 5 },
          },
        },
        decision: null,
      },
      ctx,
    );
    expect(submitNoDecision.kind).toBe("decision_required");

    // 3. Inspector chooses REWORK on Critical defect (แนวทางที่ 1) -> accepted and saved
    const submitValidRework = await submitUnitInspection(
      store,
      {
        inspectionId: inspId,
        workOrderId: "WO-001",
        planId: 100,
        answers: {
          1: { status: "NORMAL" },
          2: {
            status: "FAIL",
            defects: [
              {
                defectId: 99,
                code: "CRIT_DEF",
                nameTh: "เสื้อสูบแตก",
                severity: "CRITICAL",
                disposition: "REJECT",
              },
            ],
            photos: [{ uri: "photo1.jpg", timestamp: new Date().toISOString() }],
            video: { uri: "vid1.mp4", durationSeconds: 5 },
          },
        },
        decision: "REWORK",
      },
      ctx,
    );
    expect(submitValidRework.kind).toBe("saved");
    if (submitValidRework.kind === "saved") {
      expect(submitValidRework.inspection.action).toBe("REWORK");
      expect(submitValidRework.evaluation.result).toBe("NOT_PASSED");
      expect(submitValidRework.qtyDone).toBe(1);
    }
  });

  it("enforces 4-side walkaround photos for QC PASS/CONCESSION and skips requirement for QA", async () => {
    const store = createMemoryInspectionStore();
    store.seedTemplate(101, "QC", sampleItems);
    store.seedTemplate(101, "QA", sampleItems);
    store.seedWorkOrder({
      id: "WO-PHOTO-QC",
      planId: 101,
      woNo: "WO-2611-0101",
      qtyNeed: 5,
      qtyDone: 0,
    });
    store.seedWorkOrder({
      id: "WO-PHOTO-QA",
      planId: 101,
      woNo: "WO-2611-0102",
      qtyNeed: 5,
      qtyDone: 0,
    });

    const ctx = { actorId: "USER-A", actorName: "Inspector A" };
    const claimQcPass = await claimUnitInspection(
      store,
      { planId: 101, workOrderId: "WO-PHOTO-QC", serialPump: "SN-PASS-01", role: "QC" },
      ctx,
    );
    const qcPassId = (claimQcPass as { inspection: { id: string } }).inspection.id;

    // 1. QC PASS without photos -> missing_unit_photos
    const missingPass = await submitUnitInspection(
      store,
      {
        inspectionId: qcPassId,
        workOrderId: "WO-PHOTO-QC",
        planId: 101,
        role: "QC",
        answers: {
          1: { status: "NORMAL" },
          2: { status: "NORMAL" },
        },
        unitPhotos: [fullUnitPhotos[0]],
      },
      ctx,
    );
    expect(missingPass.kind).toBe("missing_unit_photos");
    if (missingPass.kind === "missing_unit_photos") {
      expect(missingPass.missingSlots).toEqual(["BACK", "LEFT", "RIGHT"]);
    }

    // 2. QC PASS with all 4 required + 1 extra -> saved
    const savedPass = await submitUnitInspection(
      store,
      {
        inspectionId: qcPassId,
        workOrderId: "WO-PHOTO-QC",
        planId: 101,
        role: "QC",
        answers: {
          1: { status: "NORMAL" },
          2: { status: "NORMAL" },
        },
        unitPhotos: fullUnitPhotos,
      },
      ctx,
    );
    expect(savedPass.kind).toBe("saved");
    if (savedPass.kind === "saved") {
      expect(savedPass.inspection.unitPhotos).toHaveLength(5);
    }

    // 3. QC CONCESSION requires 4 photos too
    const claimConcession = await claimUnitInspection(
      store,
      { planId: 101, workOrderId: "WO-PHOTO-QC", serialPump: "SN-CONC-01", role: "QC" },
      ctx,
    );
    const concId = (claimConcession as { inspection: { id: string } }).inspection.id;
    const missingConc = await submitUnitInspection(
      store,
      {
        inspectionId: concId,
        workOrderId: "WO-PHOTO-QC",
        planId: 101,
        role: "QC",
        answers: {
          1: { status: "NORMAL" },
          2: {
            status: "FAIL",
            defects: [
              {
                defectId: 88,
                code: "MINOR_SCRATCH",
                nameTh: "สีถลอกเล็กน้อย",
                severity: "MINOR",
                disposition: "CONCESSION",
              },
            ],
            photos: [{ uri: "p.jpg", timestamp: "2026-11-24T08:00:00Z" }],
            video: { uri: "v.mp4", durationSeconds: 4 },
          },
        },
      },
      ctx,
    );
    expect(missingConc.kind).toBe("missing_unit_photos");

    const savedConc = await submitUnitInspection(
      store,
      {
        inspectionId: concId,
        workOrderId: "WO-PHOTO-QC",
        planId: 101,
        role: "QC",
        answers: {
          1: { status: "NORMAL" },
          2: {
            status: "FAIL",
            defects: [
              {
                defectId: 88,
                code: "MINOR_SCRATCH",
                nameTh: "สีถลอกเล็กน้อย",
                severity: "MINOR",
                disposition: "CONCESSION",
              },
            ],
            photos: [{ uri: "p.jpg", timestamp: "2026-11-24T08:00:00Z" }],
            video: { uri: "v.mp4", durationSeconds: 4 },
          },
        },
        unitPhotos: fullUnitPhotos.slice(0, 4),
      },
      ctx,
    );
    expect(savedConc.kind).toBe("saved");

    // 4. QA PASS without unitPhotos -> saved (optional for QA)
    const claimQa = await claimUnitInspection(
      store,
      { planId: 101, workOrderId: "WO-PHOTO-QA", serialPump: "SN-QA-01", role: "QA" },
      ctx,
    );
    const qaId = (claimQa as { inspection: { id: string } }).inspection.id;
    const savedQa = await submitUnitInspection(
      store,
      {
        inspectionId: qaId,
        workOrderId: "WO-PHOTO-QA",
        planId: 101,
        role: "QA",
        answers: {
          1: { status: "NORMAL" },
          2: { status: "NORMAL" },
        },
      },
      ctx,
    );
    expect(savedQa.kind).toBe("saved");
  });

  it("includes specific missing evidence reason when an answered Pass item lacks required photo", async () => {
    const store = createMemoryInspectionStore();
    store.seedTemplate(
      102,
      "QC",
      sampleItems.map((item, idx) => (idx === 0 ? { ...item, photoRule: "ALWAYS" } : item)),
    );
    store.seedWorkOrder({
      id: "WO-PHOTO-RULE",
      planId: 102,
      woNo: "WO-2612-0102",
      qtyNeed: 1,
      qtyDone: 0,
    });

    const ctx = { actorId: "USER-A", actorName: "Inspector A" };
    const claim = await claimUnitInspection(
      store,
      { planId: 102, workOrderId: "WO-PHOTO-RULE", serialPump: "SN-RULE-01" },
      ctx,
    );
    const inspId = (claim as { inspection: { id: string } }).inspection.id;

    const answers: Record<number, { status: "NORMAL" }> = {};
    for (const item of sampleItems) {
      answers[item.id] = { status: "NORMAL" };
    }

    const res = await submitUnitInspection(
      store,
      {
        inspectionId: inspId,
        workOrderId: "WO-PHOTO-RULE",
        planId: 102,
        answers,
      },
      ctx,
    );

    expect(res.kind).toBe("incomplete");
    if (res.kind === "incomplete") {
      expect(res.missingItemIds).toEqual([sampleItems[0].id]);
      expect(res.message).toContain("ยังตอบไม่ครบ");
      expect(res.message).toContain(`หัวข้อ ${sampleItems[0].seq}`);
      expect(res.message).toContain("ถ่ายรูปหลักฐานภาพรวม");
    }
  });
});

it("allows additional units but reserves the last called machine for the other QC inspector", async () => {
  const store = createMemoryInspectionStore();
  store.seedWorkOrder({ id: "WO-001", qtyNeed: 3, calledQty: 4, qcAssignees: [{ userId: "A" }, { userId: "B" }] });
  const claim = (actorId: string, serialPump: string) => claimUnitInspection(
    store, { planId: 100, workOrderId: "WO-001", serialPump }, { actorId, actorName: actorId },
  );
  for (const serial of ["SN-001", "SN-002", "SN-003"]) {
    expect((await claim("A", serial)).kind).toBe("claimed");
  }
  expect((await claim("A", "SN-004")).kind).toBe("quota_full");
  expect((await claim("B", "SN-004")).kind).toBe("claimed");
});

it("keeps Need at three and permits only one concurrent fourth inspection", async () => {
  const store = createMemoryInspectionStore();
  store.seedWorkOrder({ id: "WO-004", qtyNeed: 3, qtyDone: 3, calledQty: 4 });
  expect(await store.getQuota("WO-004")).toMatchObject({ qtyNeed: 3, remaining: 1 });
  const claims = await Promise.all(["A", "B"].map((actorId) => claimUnitInspection(
    store, { planId: 100, workOrderId: "WO-004", serialPump: `SN-004-${actorId}` }, { actorId, actorName: actorId },
  )));
  expect(claims.map((item) => item.kind).sort()).toEqual(["claimed", "quota_full"]);
  expect(await store.getQuota("WO-004")).toMatchObject({ qtyNeed: 3, remaining: 0, inProgress: 1 });
});
