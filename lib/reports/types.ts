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

export type ReportUnitItem = {
  id: string;
  serialPump: string;
  serialMotor: string;
  serialSupplier: string | null;
  role: "QC" | "QA";
  cycleNo: number;
  roundNo: number;
  result: string;
  failureDecision: string | null;
  inspectorName: string;
  completedAt: string | null;
  defectsList: string | null;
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
    passCount: number;
    rejectCount: number;
    decision: "ACCEPT" | "REJECT" | "PENDING";
  };
  defectBreakdown: ReportDefectItem[];
};

export type InspectionReportDetails = {
  defectPhotos: ReportPhoto[];
  unitPhotos?: ReportUnitPhoto[];
  inspectedUnits: ReportUnitItem[];
  approvals: ReportApproval[];
};

export type InspectionReportData = InspectionReportOverview & InspectionReportDetails & {
  qaSummary: { sampledSerials: string[] };
};

export type ReportsListItem = {
  id: number;
  planNo: string;
  docNo: string;
  docType: string;
  vendorName: string | null;
  modelCode: string;
  brandName: string;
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
};

export type ReportsListResponse = {
  reports: ReportsListItem[];
  total: number;
  counts: {
    all: number;
    completed: number;
    qaPending: number;
    qcInProgress: number;
  };
};
