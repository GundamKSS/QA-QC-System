import type { InspectionRole, ItemAnswer, ReworkItemAnswer, UnitResult } from "@/lib/inspections/types";

export type QaReworkFlag = {
  ownerSide: InspectionRole;
  assignedInspectorId?: string | null;
  returnedBy?: string | null;
  returnedAt?: string | null;
};

/** Parse the optional `qaRework` routing metadata stored in `unit_inspections.flags`. */
export function parseQaReworkFlag(flags: string | null | undefined): QaReworkFlag | null {
  if (!flags) return null;
  try {
    const parsed = JSON.parse(flags) as { qaRework?: Partial<QaReworkFlag> | null };
    const meta = parsed?.qaRework;
    if (!meta || (meta.ownerSide !== "QC" && meta.ownerSide !== "QA")) return null;
    return {
      ownerSide: meta.ownerSide,
      ...(typeof meta.assignedInspectorId === "string" || meta.assignedInspectorId === null
        ? { assignedInspectorId: meta.assignedInspectorId }
        : {}),
      ...(typeof meta.returnedBy === "string" || meta.returnedBy === null
        ? { returnedBy: meta.returnedBy }
        : {}),
      ...(typeof meta.returnedAt === "string" || meta.returnedAt === null
        ? { returnedAt: meta.returnedAt }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Resolves which team owns a pending rework separately from which role detected the failure.
 * Admin-ordered reworks always route to QC.
 */
export function reworkOwnerSideOf(item: {
  role: InspectionRole;
  reworkSide?: InspectionRole | null;
  adminOrder?: unknown;
}): InspectionRole {
  if (item.reworkSide === "QC" || item.reworkSide === "QA") return item.reworkSide;
  if (item.adminOrder) return "QC";
  return item.role;
}

/** Empty optional notes must not erase the repair method selected by QC. */
export function reworkFixDescription(fix: NonNullable<ReworkItemAnswer["fixes"]>[number]): string {
  return fix.fixNote?.trim() || fix.fixMethod.trim();
}


/** A repair round passes only when each item checked in that round passes or is N/A. */
export function reworkResult(answers: Record<number, Pick<ItemAnswer, "status">>): Extract<UnitResult, "PASS" | "NOT_PASSED"> {
  return Object.values(answers).every(({ status }) => status === "NORMAL" || status === "NA") ? "PASS" : "NOT_PASSED";
}
