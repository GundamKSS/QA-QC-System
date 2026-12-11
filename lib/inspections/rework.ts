import type { ReworkItemAnswer } from "@/lib/inspections/types";

/** Empty optional notes must not erase the repair method selected by QC. */
export function reworkFixDescription(fix: NonNullable<ReworkItemAnswer["fixes"]>[number]): string {
  return fix.fixNote?.trim() || fix.fixMethod.trim();
}
