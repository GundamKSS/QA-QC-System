import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadJobs: vi.fn(),
  lookupReceiptDoc: vi.fn(),
  getPlanStore: vi.fn(),
}));

vi.mock("@/lib/plans/jobs", () => ({
  loadJobs: mocks.loadJobs,
}));

vi.mock("@/lib/plans/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/plans/service")>();
  return {
    ...actual,
    lookupReceiptDoc: mocks.lookupReceiptDoc,
  };
});

vi.mock("@/lib/plans/runtime", () => ({
  getPlanStore: mocks.getPlanStore,
}));

import { lookupScan } from "@/lib/scan/service";
import { isJobCompletedForUser } from "@/lib/scan/rules";
import type { SessionUser } from "@/lib/auth/types";
import type { JobItem } from "@/lib/plans/jobs";

const inspectorUser: SessionUser = {
  id: "42",
  employeeCode: "TRW0042",
  fullName: "สมชาย ผู้ตรวจ",
  roles: ["QC_INSPECTOR"],
  mustChangePassword: false,
};

const sampleJob: JobItem = {
  id: "job-101",
  planId: 1,
  woNo: "QP-2610-001-01",
  type: "QC",
  calledQty: 15,
  calledDate: "2026-10-22",
  qtyNeed: 15,
  qtyDone: 3,
  status: "IN_PROGRESS",
  modelCode: "PP-23P",
  description: "ปั๊มสายพาน 5HP",
  docType: "PO",
  docNo: "WO1274/69",
  vendorName: null,
  assignees: [
    {
      userId: "42",
      name: "สมชาย ผู้ตรวจ",
      targetQty: 5,
      doneQty: 3,
      reworkPending: 0,
    },
  ],
  reworkCount: 0,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getPlanStore.mockReturnValue({});
  mocks.lookupReceiptDoc.mockResolvedValue({ kind: "new", docNoNormalized: "" });
  mocks.loadJobs.mockResolvedValue({
    view: "mine",
    me: "42",
    jobs: [sampleJob],
    reworks: [],
  });
});

describe("isJobCompletedForUser rule", () => {
  it("marks as completed when the entire job hits qtyNeed", () => {
    expect(isJobCompletedForUser({ qtyNeed: 10, qtyDone: 10 }, "42")).toBe(true);
    expect(isJobCompletedForUser({ qtyNeed: 10, qtyDone: 11 }, "42")).toBe(true);
    expect(isJobCompletedForUser({ qtyNeed: 10, qtyDone: 8 }, "42")).toBe(false);
  });

  it("marks as completed when individual user hits targetQty and has 0 rework", () => {
    const job = {
      qtyNeed: 20,
      qtyDone: 5,
      assignees: [{ userId: "42", name: "สมชาย", targetQty: 5, doneQty: 5, reworkPending: 0 }],
    };
    expect(isJobCompletedForUser(job, "42")).toBe(true);
  });

  it("does not mark as completed when user has not reached targetQty or has pending rework", () => {
    const jobIncomplete = {
      qtyNeed: 20,
      qtyDone: 4,
      assignees: [{ userId: "42", name: "สมชาย", targetQty: 5, doneQty: 4, reworkPending: 0 }],
    };
    expect(isJobCompletedForUser(jobIncomplete, "42")).toBe(false);

    const jobWithRework = {
      qtyNeed: 20,
      qtyDone: 5,
      assignees: [{ userId: "42", name: "สมชาย", targetQty: 5, doneQty: 5, reworkPending: 1 }],
    };
    expect(isJobCompletedForUser(jobWithRework, "42")).toBe(false);
  });
});

describe("lookupScan — Service logic with quota check", () => {
  it.each([
    ["SUBMITTED", 3, true],
    ["SUBMITTED", 4, false],
    ["CLOSED", 3, false],
  ] as const)("offers extra QC scans only before QA handoff with capacity (%s, %i)", async (status, qtyDone, available) => {
    const job = {
      ...sampleJob, status, qtyDone, calledQty: 4, qtyNeed: 3,
      assignees: [{ ...sampleJob.assignees[0], targetQty: 2, doneQty: 1 }, { userId: "43", name: "QC", doneQty: 2 }],
    };
    mocks.loadJobs.mockResolvedValue({ view: "mine", me: "42", jobs: [job], reworks: [] });
    const result = await lookupScan(inspectorUser, "SN69/00004");
    expect(result.availableJobs).toEqual(available ? [job] : []);
  });

  it("automatically matches in-house pump QR when user still has quota remaining", async () => {
    const rawQr =
      "5x3 HP 260L. (PP-23P) + MOTOR|FG1004-000675|WC:WMT-409|MODEL:PP-23P|FIC:FG-MT-00156|Date:2569/10/22|WO1274/69|SN69/00014-15";

    const result = await lookupScan(inspectorUser, rawQr);

    expect(result.kind).toBe("INTERNAL_PUMP");
    if (result.kind === "INTERNAL_PUMP") {
      expect(result.parsed.woNo).toBe("WO1274/69");
      expect(result.parsed.modelCode).toBe("PP-23P");
      expect(result.parsed.serial).toBe("SN69/00014-15");
      expect(result.matchedJob).not.toBeNull();
      expect(result.matchedJob?.id).toBe("job-101");
      expect(result.availableJobs).toHaveLength(1);
    }
  });

  it("allows extra QC inspections after meeting a personal target while the team still needs units", async () => {
    const completedJob: JobItem = {
      ...sampleJob,
      qtyDone: 5,
      assignees: [
        {
          userId: "42",
          name: "สมชาย ผู้ตรวจ",
          targetQty: 5,
          doneQty: 5,
          reworkPending: 0,
        },
      ],
    };

    mocks.loadJobs.mockResolvedValue({
      view: "mine",
      me: "42",
      jobs: [completedJob],
      reworks: [],
    });

    const rawQr =
      "5x3 HP 260L. (PP-23P) + MOTOR|FG1004-000675|WC:WMT-409|MODEL:PP-23P|FIC:FG-MT-00156|Date:2569/10/22|WO1274/69|SN69/00014-15";

    const result = await lookupScan(inspectorUser, rawQr);

    expect(result.kind).toBe("INTERNAL_PUMP");
    if (result.kind === "INTERNAL_PUMP") {
      expect(result.matchedJob).toEqual(completedJob);
      expect(result.completedNote).toBeNull();
      expect(result.availableJobs).toHaveLength(1);
    }
  });

  it("handles in-house pump QR when no matching work order is found", async () => {
    const rawQr =
      "5x3 HP 260L. (PP-23P) + MOTOR|FG1004-000675|WC:WMT-409|MODEL:PP-23P|FIC:FG-MT-00156|Date:2569/10/22|WO9999/69|SN69/00099-15";

    const result = await lookupScan(inspectorUser, rawQr);

    expect(result.kind).toBe("INTERNAL_PUMP");
    if (result.kind === "INTERNAL_PUMP") {
      expect(result.parsed.woNo).toBe("WO9999/69");
      expect(result.matchedJob).toBeNull();
      expect(result.availableJobs).toHaveLength(1);
    }
  });

  it("handles generic / imported barcode and provides only incomplete active jobs for selection", async () => {
    const rawBarcode = "SN-2611-001";

    const result = await lookupScan(inspectorUser, rawBarcode);

    expect(result.kind).toBe("GENERIC_OR_IMPORTED");
    if (result.kind === "GENERIC_OR_IMPORTED") {
      expect(result.serial).toBe("SN-2611-001");
      expect(result.matchedJob).toBeNull();
      expect(result.availableJobs).toHaveLength(1);
      expect(result.availableJobs[0].id).toBe("job-101");
    }
  });

  it("matches the assigned QC work order for Dev", async () => {
    const devUser: SessionUser = {
      id: "2",
      employeeCode: "DEV",
      fullName: "dev gundam",
      roles: ["QC_INSPECTOR"],
      mustChangePassword: false,
    };

    const devJob = {
      ...sampleJob,
      assignees: [{ ...sampleJob.assignees[0], userId: devUser.id }],
    };
    mocks.loadJobs.mockResolvedValue({ me: devUser.id, jobs: [devJob] });

    const rawQr =
      "5x3 HP 260L. (PP-23P) + MOTOR|FG1004-000675|WC:WMT-409|MODEL:PP-23P|FIC:FG-MT-00156|Date:2569/10/22|WO1274/69|SN69/00014-15";

    const result = await lookupScan(devUser, rawQr);

    expect(result.kind).toBe("INTERNAL_PUMP");
    if (result.kind === "INTERNAL_PUMP") {
      expect(result.matchedJob).toEqual(devJob);
      expect(result.completedNote).toBeNull();
      expect(result.availableJobs).toEqual([devJob]);
    }
  });

  it("scopes scan lookup to QA work orders for QA_INSPECTOR", async () => {
    const qaInspector: SessionUser = {
      id: "15",
      employeeCode: "DEMO_QA01",
      fullName: "เดโม ผู้ตรวจ QA",
      roles: ["QA_INSPECTOR"],
      mustChangePassword: false,
    };

    const qaJob: JobItem = {
      ...sampleJob,
      id: "job-qa-201",
      woNo: "QP-2610-001-QA",
      type: "QA",
      assignees: [
        {
          userId: "15",
          name: "เดโม ผู้ตรวจ QA",
          targetQty: 5,
          doneQty: 1,
          reworkPending: 0,
        },
      ],
    };

    mocks.loadJobs.mockResolvedValue({
      view: "mine",
      me: "15",
      jobs: [qaJob],
      reworks: [],
    });

    const rawQr =
      "5x3 HP 260L. (PP-23P) + MOTOR|FG1004-000675|WC:WMT-409|MODEL:PP-23P|FIC:FG-MT-00156|Date:2569/10/22|WO1274/69|SN69/00014-15";

    const result = await lookupScan(qaInspector, rawQr);

    expect(mocks.loadJobs).toHaveBeenCalledWith(qaInspector, "mine", "QA");
    expect(result.kind).toBe("INTERNAL_PUMP");
    if (result.kind === "INTERNAL_PUMP") {
      expect(result.matchedJob?.id).toBe("job-qa-201");
      expect(result.matchedJob?.type).toBe("QA");
      expect(result.availableJobs).toHaveLength(1);
    }
  });

  it("allows QA_HEAD to fall back to all QA work orders when not directly assigned", async () => {
    const qaHead: SessionUser = {
      id: "10",
      employeeCode: "DEMO_QAHEAD",
      fullName: "เดโม หัวหน้า QA",
      roles: ["QA_HEAD"],
      mustChangePassword: false,
    };

    const qaJob: JobItem = {
      ...sampleJob,
      id: "job-qa-202",
      woNo: "QP-2610-001-QA",
      type: "QA",
      assignees: [{ userId: "15", name: "เดโม ผู้ตรวจ QA", targetQty: 5, doneQty: 1, reworkPending: 0 }],
    };

    mocks.loadJobs
      .mockResolvedValueOnce({ view: "mine", me: "10", jobs: [], reworks: [] })
      .mockResolvedValueOnce({ view: "all", me: "10", jobs: [qaJob], reworks: [] });

    const rawQr =
      "5x3 HP 260L. (PP-23P) + MOTOR|FG1004-000675|WC:WMT-409|MODEL:PP-23P|FIC:FG-MT-00156|Date:2569/10/22|WO1274/69|SN69/00014-15";

    const result = await lookupScan(qaHead, rawQr);

    expect(mocks.loadJobs).toHaveBeenNthCalledWith(1, qaHead, "mine", "QA");
    expect(mocks.loadJobs).toHaveBeenNthCalledWith(2, qaHead, "all", "QA");
    expect(result.kind).toBe("INTERNAL_PUMP");
    if (result.kind === "INTERNAL_PUMP") {
      expect(result.matchedJob?.id).toBe("job-qa-202");
    }
  });

  it("returns existingPlan when an ADMIN scans a WO+Model whose plan already exists without an open job", async () => {
    const adminUser: SessionUser = {
      id: "1",
      employeeCode: "ADMIN",
      fullName: "แอดมิน",
      roles: ["ADMIN"],
      mustChangePassword: false,
    };

    mocks.loadJobs.mockResolvedValue({ view: "mine", me: "1", jobs: [], reworks: [] });
    mocks.lookupReceiptDoc.mockResolvedValue({
      kind: "found",
      docNoNormalized: "WO1079/69",
      header: { invoiceDate: null, docDate: "2026-11-30", expectedSkuCount: null, department: "408", qcDeadline: null, remarks: null },
      vendorId: null,
      vendorName: null,
      plans: [{ id: 88, planNo: "QP-2612-0088", modelId: 5, modelCode: "XM-2525" }],
    });

    const rawQr =
      "AIRCOMP.PUMA-X ROTARY 25 L. (XM-2525)|FG1004-000100|WC:WAS-408|MODEL:XM-2525|FIC:FG-AS-00010|Date:2569/11/30|WO1079/69|SN69/00194";

    const result = await lookupScan(adminUser, rawQr);

    expect(result.kind).toBe("INTERNAL_PUMP");
    if (result.kind === "INTERNAL_PUMP") {
      expect(result.matchedJob).toBeNull();
      expect(result.canOpenPlan).toBe(true);
      expect(result.existingPlan).toEqual({ id: 88, planNo: "QP-2612-0088", modelCode: "XM-2525" });
    }
  });

  it("skips existingPlan lookup for inspectors without plan-open access", async () => {
    const rawQr =
      "5x3 HP 260L. (PP-23P) + MOTOR|FG1004-000675|WC:WMT-409|MODEL:PP-23P|FIC:FG-MT-00156|Date:2569/10/22|WO9999/69|SN69/00099-15";

    const result = await lookupScan(inspectorUser, rawQr);

    expect(mocks.lookupReceiptDoc).not.toHaveBeenCalled();
    expect(result.kind).toBe("INTERNAL_PUMP");
    if (result.kind === "INTERNAL_PUMP") {
      expect(result.canOpenPlan).toBe(false);
      expect(result.existingPlan).toBeNull();
    }
  });
});
