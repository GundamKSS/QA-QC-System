import type { UnitAdminStatusInfo } from "@/lib/inspections/types";

export type ReportApproval = {
  role: "PREPARED_BY" | "REVIEWED_BY" | "APPROVED_BY";
  title: string;
  name: string;
  employeeCode: string;
  signedAt: string | null;
  status: "APPROVED" | "PENDING" | "REJECTED";
};

export type ReportDefectItem = {
  defectId: number;
  defectCode: string;
  defectName: string;
  defectNameEn: string | null;
  category: string | null;
  severity: "CRITICAL" | "MAJOR" | "MINOR";
  causeTag: "SUPPLIER" | "TRANSPORT" | "INTERNAL" | "UNKNOWN" | null;
  affectedUnitsCount: number;
  occurrenceRatePercent: number;
  expectedLotCount: number;
  percentOfLot: number;
  dispositionApplied: string;
  discoveredByRole: "QC" | "QA";
  fixMethod: string | null;
  /** Auto-pulled repair notes recorded by QC during Rework for this defect (before any manual summary override). */
  reworkFixMethod?: string | null;
  recommendation: string | null;
  materialCost: number | null;
  partsCost: number | null;
  laborCost: number | null;
};

export type ReportPhoto = {
  id: string;
  unitId?: string;
  kind?: "PHOTO" | "VIDEO";
  role?: "QC" | "QA";
  roundNo?: number;
  cycleNo?: number;
  modelCode?: string;
  serialPump: string;
  serialMotor?: string;
  itemSeq?: number | null;
  topicCode?: string | null;
  itemTitle?: string | null;
  itemRemark?: string | null;
  defectCode?: string | null;
  defectName: string;
  part: string | null;
  severity?: "CRITICAL" | "MAJOR" | "MINOR";
  dispositionApplied?: string | null;
  isUnitPhoto?: boolean;
  photoSlot?: string | null;
  uri: string;
  mime: string;
  capturedAt: string;
  inspectorName: string;
};

export type ReportUnitPhoto = {
  id: string;
  unitId: string;
  role: "QC" | "QA";
  roundNo: number;
  cycleNo: number;
  modelCode: string;
  serialPump: string;
  serialMotor: string | null;
  result: string;
  slot: string;
  caption: string;
  uri: string;
  mime: string;
  capturedAt: string;
  inspectorName: string;
};

export type ReportUnitCorrectionStatus = {
  reason: string;
  returnedBy: string;
  returnedAt: string;
  dueAt: string;
  isOverdue: boolean;
  overdueHours: number;
  remainingHours: number;
  revisionNo: number;
};

export type ReportUnitItem = {
  isQaSample?: boolean;
  id: string;
  serialPump: string;
  serialMotor: string;
  serialSupplier: string | null;
  role: "QC" | "QA";
  cycleNo: number;
  roundNo: number;
  result: string;
  status?: "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  failureDecision: string | null;
  inspectorName: string;
  completedAt: string | null;
  defectsList: string | null;
  fixNotes?: string | null;
  correctionStatus?: ReportUnitCorrectionStatus | null;
  adminStatus?: UnitAdminStatusInfo | null;
  revisionCount?: number;
};

export type ReportWorkflowEvent = {
  id: number;
  fromStatus: string | null;
  toStatus: string;
  at: string;
  actorName: string;
  employeeCode: string;
  reason: string | null;
};

export type ReportWorkflowState = {
  isLocked: boolean;
  pendingReturnCount: number;
  pendingReworkCount: number;
  pendingAdminEditCount?: number;
  pendingAdminReworkCount?: number;
  history: ReportWorkflowEvent[];
};

export type InspectionReportOverview = {
  plan: {
    id: number;
    planNo: string;
    status: string;
    createdAt: string;
    updatedAt: string;
    docNo: string;
    docType: string;
    department: string | null;
    vendorName: string | null;
    vendorCode: string | null;
    modelCode: string;
    fgCode: string | null;
    modelDescription: string | null;
    brandName: string;
    brandGroup: string;
    pumpType: string | null;
    lotQty: number;
    qcRequired: number;
    qcDoneTotal: number;
    qaRequired: number;
    qaDoneTotal: number;
    aqlLevel: string;
    aqlSampleSize: number;
    aqlAcceptNum: number;
    aqlRejectNum: number;
  };
  qcSummary: {
    totalInspected: number;
    passCount: number;
    concessionCount: number;
    reworkCount: number;
    rejectCount: number;
    firstTimePassRate: number;
  };
  qaSummary: {
    totalSampled: number;
    repairedCount?: number;
    pendingCount?: number;
    passCount: number;
    rejectCount: number;
    decision: "ACCEPT" | "REJECT" | "PENDING";
  };
  defectBreakdown: ReportDefectItem[];
};

export type ReportQcCorrection = {
  id: string;
  planNo: string;
  at: string;
  actor: string;
  serialPump: string;
  roundNo: number;
  itemTitle: string;
  reason: string;
  decisionLabel?: string | null;
  assignedInspectorName?: string | null;
};

export type InspectionReportDetails = {
  qcCorrections?: ReportQcCorrection[];
  defectPhotos: ReportPhoto[];
  unitPhotos?: ReportUnitPhoto[];
  inspectedUnits: ReportUnitItem[];
  approvals: ReportApproval[];
  workflow?: ReportWorkflowState;
};

export type InspectionReportData = InspectionReportOverview & InspectionReportDetails & {
  qaSummary: { sampledSerials: string[] };
};

export type ReportsListItem = {
  id: number;
  planNo: string;
  docNo: string;
  docType: string;
  vendorId: number | null;
  vendorName: string | null;
  modelId: number;
  modelCode: string;
  brandName: string;
  pumpTypeId: number | null;
  pumpType: string | null;
  lotQty: number;
  qcDoneTotal: number;
  qcRequired: number;
  qaDoneTotal: number;
  qaRequired: number;
  status: string;
  createdAt: string;
  qcCompletedAt: string | null;
  defectsCount: number;
  ageDays: number;
  adminEditingCount?: number;
  adminReworkCount?: number;
  matchedSerials?: string[];
};

export type ReportsFilterOptions = {
  vendors: { id: number; name: string }[];
  models: { id: number; code: string; brandName: string }[];
  pumpTypes: { id: number; name: string }[];
};

export type ReportsListResponse = {
  reports: ReportsListItem[];
  total: number;
  counts: {
    all: number;
    completed: number;
    qaPending: number;
    qcInProgress: number;
    overdue: number;
  };
  options?: ReportsFilterOptions;
};
