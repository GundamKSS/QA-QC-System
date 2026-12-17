import type { SelectedDefect } from "@/lib/inspections/types";

/**
 * Common Standard Defects fallback/shared pool so any checklist item (including newly added items)
 * always has an easy-to-tap common list of defects on mobile.
 */
export const COMMON_STANDARD_DEFECTS: readonly SelectedDefect[] = [
  {
    defectId: 5,
    code: "DEF00003",
    nameTh: "สีถลอก / รอยขีดข่วนภายนอก",
    part: "ถัง",
    severity: "MINOR",
    disposition: "CONCESSION",
  },
  {
    defectId: 10,
    code: "DEF00008",
    nameTh: "น็อตยึดหรือชิ้นส่วนประกอบหลวม",
    part: "ฐาน",
    severity: "MAJOR",
    disposition: "REWORK",
  },
  {
    defectId: 8,
    code: "DEF00006",
    nameTh: "พบการรั่วซึม (ลม / น้ำมัน)",
    part: "ข้อต่อ/วาล์ว",
    severity: "MAJOR",
    disposition: "REWORK",
  },
  {
    defectId: 120,
    code: "DEF00118",
    nameTh: "เสียงดังผิดปกติ / สั่นสะเทือนเกินเกณฑ์",
    part: "หัวปั๊ม",
    severity: "MAJOR",
    disposition: "CHOOSE",
  },
  {
    defectId: 3,
    code: "DEF00001",
    nameTh: "ชิ้นส่วนชำรุด แตกหัก หรือผิดสเปก",
    part: "แขนจับ",
    severity: "CRITICAL",
    disposition: "REJECT",
  },
];
