import type { ItemAnswer, UnitResult } from "@/lib/inspections/types";
import type { ReworkItemAnswer } from "@/lib/inspections/types";

/** Empty optional notes must not erase the repair method selected by QC. */
export function reworkFixDescription(fix: NonNullable<ReworkItemAnswer["fixes"]>[number]): string {
  return fix.fixNote?.trim() || fix.fixMethod.trim();
}


/** A repair round passes only when each item checked in that round passes or is N/A. */
export function reworkResult(answers: Record<number, Pick<ItemAnswer, "status">>): Extract<UnitResult, "PASS" | "NOT_PASSED"> {
  return Object.values(answers).every(({ status }) => status === "NORMAL" || status === "NA") ? "PASS" : "NOT_PASSED";
}
