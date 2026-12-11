"use client";

import { useId, useState } from "react";
import { useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import { ScanIcon } from "@/components/dom/Icons";
import { CameraScanDialog } from "@/components/scan/CameraScanDialog";
import { fillFromQr, parsePumpQr, type QrFill } from "@/lib/plans/qr";
import type { ModelInfo } from "@/lib/plans/store";

type Props = { models: readonly ModelInfo[]; onFill: (fill: QrFill) => void };
// Same look as the open-plan form's own sections.
const sectionClass = "space-y-3 app-panel rounded-panel border border-carbon-700 bg-carbon-800 p-4 sm:p-5";
const dateText = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * "สแกน QR สติ๊กเกอร์" box of the open-plan form (FR-PLAN-05, docs/03 BR-18). Phone camera only (user, 28 Oct 2026:
 * no keyboard-wedge scanner box). What was read goes up through `onFill`.
 */
export function PlanQrScan({ models, onFill }: Props) {
  const base = useId();
  const { notify } = useDynamicIslandActions();
  const [camera, setCamera] = useState(false);

  function read(raw: string) {
    const parsed = parsePumpQr(raw);
    if (!parsed.ok) {
      notify({ tone: "error", message: parsed.message });
      return;
    }
    const fill = fillFromQr(parsed.data, models);
    onFill(fill);
    notify({
      tone: fill.warnings.length ? "warning" : "success",
      durationMs: 5000,
      message: fill.warnings.join(" · ") || `อ่าน QR แล้ว · ${parsed.data.woNo}`,
      detail: `${parsed.data.modelCode} · แผนก ${parsed.data.department} · ${parsed.data.lotQty !== null ? `ล็อต ${parsed.data.lotQty} เครื่อง` : "กรอกจำนวนล็อตเอง"} · ${dateText(parsed.data.productionDate)}`,
    });
  }

  return (
    <section aria-labelledby={`${base}-title`} className={sectionClass}>
      <h3 id={`${base}-title`} className="text-base font-medium text-ti-50">
        สแกน QR สติ๊กเกอร์ <span className="text-sm font-normal text-ti-400">(ปั๊มผลิตเอง)</span>
      </h3>
      <p className="text-xs text-ti-500">กดสแกนด้วยกล้องแล้วเล็ง QR ฝั่งขวาของสติ๊กเกอร์ — ระบบเติมเลข WO แผนก Model วันที่ และจำนวนล็อตให้ แก้ต่อได้</p>
      <button
        type="button"
        onClick={() => setCamera(true)}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-control app-primary-action bg-ember-500 px-4 text-sm font-semibold text-carbon-900 transition-colors hover:bg-ember-400 sm:w-auto"
      >
        <ScanIcon aria-hidden="true" className="size-5" />
        สแกนด้วยกล้อง
      </button>
      {camera && (
        <CameraScanDialog
          title="สแกน QR สติ๊กเกอร์"
          hint="เล็ง QR ฝั่งขวาของสติ๊กเกอร์ให้อยู่ในกรอบ"
          // Both QR codes of a sticker often fit in the frame: take only the one that parses, and say why the other is skipped.
          check={(scanned) => {
            const parsed = parsePumpQr(scanned);
            return parsed.ok ? true : parsed.message;
          }}
          onClose={() => setCamera(false)}
          onRead={(scanned) => {
            setCamera(false);
            read(scanned);
          }}
        />
      )}
    </section>
  );
}
