"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useConfirm } from "@/components/feedback/ConfirmDialogProvider";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { LoadError } from "@/components/feedback/LoadError";
import { ChecklistItemCard } from "@/components/inspections/ChecklistItemCard";
import { InspectionIntroMedia } from "@/components/inspections/InspectionIntroMedia";
import { InspectionStepIsland } from "@/components/inspections/InspectionStepIsland";
import { InspectionTopicDock } from "@/components/inspections/InspectionTopicDock";
import { InspectionResultChoices } from "@/components/inspections/RunnerActionDock";
import { StepMinimalAnimation } from "@/components/inspections/StepMinimalAnimation";
import {
  TopicDefectChecklist,
  type DefectCheckChoice,
} from "@/components/inspections/TopicDefectChecklist";
import { when } from "@/components/plans/PlanBits";
import { useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import { useApiRead } from "@/lib/api/client";
import { invalidateApiReads } from "@/lib/api/invalidate";
import { useReducedMotion } from "@/lib/hooks/useBrowserState";
import {
  ADMIN_DECISION_LABELS,
  ADMIN_STATUS_LABELS,
  CORRECTION_REASON_LIMIT,
  outcomeToAdminDecision,
  type AdminDecisionKind,
  type AdminFlowTopicInput,
  type CorrectionData,
  type CorrectionItem,
} from "@/lib/inspections/correction";
import { triggerHaptic } from "@/lib/inspections/haptics";
import { reworkResult } from "@/lib/inspections/rework";
import {
  defectRowKey,
  evalUnitResult,
  matchesDefect,
  UNIT_PHOTO_SLOT_LABELS,
  UNIT_RESULT_LABELS,
} from "@/lib/inspections/rules";
import { COMMON_STANDARD_DEFECTS } from "@/lib/inspections/standard-defects";
import {
  UNIT_PHOTO_SLOTS,
  type AdminDecisionKind as DecisionKind,
  type InspectionPhoto,
  type ItemAnswer,
  type SelectedDefect,
  type UnitPhotoSlot,
  type UnitResult,
  type UnitWalkaroundPhoto,
} from "@/lib/inspections/types";

const secondaryButton =
  "inline-flex min-h-10 items-center justify-center rounded-control border border-carbon-600 bg-carbon-800 px-3 text-xs font-semibold text-ti-100 hover:border-ti-400 disabled:opacity-50 cursor-pointer";
const inputClass =
  "min-h-11 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 py-2 text-sm text-ti-50 focus:border-ember-500 focus:outline-none";

const REASON_PRESETS = [
  "แก้ไขค่าที่บันทึกให้ถูกต้องตรงตามจริง",
  "ตรวจสอบข้อมูลเพิ่มเติมแล้ว สั่งให้ QC ตรวจเช็คซ้ำ (Rework)",
  "ตรวจสอบหลักฐานครบถ้วนแล้ว อนุมัติให้ผ่านเกณฑ์",
  "ข้อมูลความบกพร่องชัดเจน สั่งคัดออก (Reject)",
] as const;

/** Downscales & compresses an uploaded image file to a compact JPEG data URI (< ~400 KB) for fast submission. */
async function compressImageFileToDataUri(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("อ่านไฟล์รูปภาพไม่สำเร็จ"));
    reader.readAsDataURL(file);
  });

  if (typeof document === "undefined") return rawDataUrl;

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxW = 1280;
        const maxH = 960;
        const nw = img.naturalWidth || maxW;
        const nh = img.naturalHeight || maxH;
        const scale = Math.min(1, maxW / nw, maxH / nh);
        const w = Math.max(1, Math.round(nw * scale));
        const h = Math.max(1, Math.round(nh * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.8));
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

function buildInitialAnswer(topic: CorrectionItem): ItemAnswer {
  return {
    status: topic.status,
    value: topic.value,
    remark: topic.remark,
    defects: topic.findings.map((f) => ({ ...f })),
    naDefectKeys: topic.naKeys ? [...topic.naKeys] : undefined,
    photos: topic.photos ? topic.photos.map((p) => ({ ...p })) : [],
    video: topic.video ? { ...topic.video } : null,
    defectVideos: topic.defectVideos ? topic.defectVideos.map((dv) => ({ ...dv })) : [],
  };
}

function buildInitialChecks(topic: CorrectionItem): Record<string, DefectCheckChoice> {
  const bindings = [
    ...topic.bindings,
    ...topic.findings.filter((f) => !topic.bindings.some((b) => matchesDefect(f, b))),
  ];
  return Object.fromEntries(
    bindings.map((binding, index) => {
      const key = defectRowKey(binding, index);
      if (topic.findings.some((finding) => matchesDefect(finding, binding))) return [key, "NG"];
      return [key, (topic.naKeys?.includes(key) ?? topic.status === "NA") ? "NA" : "PASS"];
    }),
  );
}

function isTopicModified(topic: CorrectionItem, current: ItemAnswer | undefined): boolean {
  if (!current) return false;
  if ((current.status ?? topic.status) !== topic.status) return true;
  if ((current.value ?? "") !== (topic.value ?? "")) return true;
  if ((current.remark ?? "") !== (topic.remark ?? "")) return true;
  const origNa = [...(topic.naKeys ?? (topic.status === "NA" ? topic.bindings.map(defectRowKey) : []))].sort();
  const nextNa = [...(current.naDefectKeys ?? origNa)].sort();
  if (JSON.stringify(origNa) !== JSON.stringify(nextNa)) return true;

  const origDef = topic.findings
    .map((f) => `${f.itemDefectId ?? ""}:${f.defectId}:${f.measuredValue ?? ""}`)
    .sort();
  const nextDef = (current.status === "FAIL" ? (current.defects ?? []) : [])
    .map((f) => `${f.itemDefectId ?? ""}:${f.defectId}:${f.measuredValue ?? ""}`)
    .sort();
  if (JSON.stringify(origDef) !== JSON.stringify(nextDef)) return true;

  const origPhotoCount = topic.photos?.length ?? 0;
  const curPhotos = current.photos ?? [];
  if (
    curPhotos.length !== origPhotoCount ||
    curPhotos.some((p) => p.uri.startsWith("data:image/") && !p.id)
  ) {
    return true;
  }
  return false;
}

export function InspectionCorrectionView({
  planId,
  inspectionId,
  returnTo,
}: {
  planId: number;
  inspectionId: string;
  returnTo?: string;
}) {
  const url = `/api/plans/${planId}/inspections/${inspectionId}/correction`;
  const back = returnTo ?? `/plans/${planId}?tab=inspections`;
  const { data, loading, error, reload } = useApiRead<CorrectionData>(url);

  if (!data) {
    return error ? (
      <div className="mx-auto max-w-xl space-y-3 p-4">
        <LoadError message={error} onRetry={reload} />
        <Link className={secondaryButton} href={back}>
          ← กลับหน้าก่อนหน้า
        </Link>
      </div>
    ) : (
      <CompressorLoader label="กำลังโหลดเช็กลิสต์สำหรับแก้ไข…" />
    );
  }

  return (
    <CorrectionFlowRunner
      key={data.revision}
      data={data}
      planId={planId}
      url={url}
      back={back}
      loading={loading}
      error={error}
      reload={reload}
    />
  );
}

function CorrectionFlowRunner({
  data,
  planId,
  url,
  back,
  loading,
  error,
  reload,
}: {
  data: CorrectionData;
  planId: number;
  url: string;
  back: string;
  loading: boolean;
  error: string | null;
  reload: () => void;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const { notify } = useDynamicIslandActions();
  const noMotion = useReducedMotion();

  const { items } = data;
  const [stage, setStage] = useState<"checklist" | "unit-photos">("checklist");
  const [index, setIndex] = useState(0);
  const [answersByItem, setAnswersByItem] = useState<Record<number, ItemAnswer>>(() =>
    Object.fromEntries(items.map((t) => [t.itemId, buildInitialAnswer(t)])),
  );
  const [checksByItem, setChecksByItem] = useState<
    Record<number, Record<string, DefectCheckChoice>>
  >(() => Object.fromEntries(items.map((t) => [t.itemId, buildInitialChecks(t)])));
  const [unitPhotos, setUnitPhotos] = useState<UnitWalkaroundPhoto[]>(
    () => data.overview.unitPhotos ?? [],
  );
  const [unitPhotosTouched, setUnitPhotosTouched] = useState(false);

  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const submittedOkRef = useRef(false);

  const defaultInspectorId = useMemo(() => {
    const list = data.qcInspectors ?? [];
    const orig = list.find((i) => i.isOriginal);
    if (orig) return orig.id;
    const wo = list.find((i) => i.isWorkOrderAssignee);
    if (wo) return wo.id;
    return data.inspectorId ?? list[0]?.id ?? "";
  }, [data.qcInspectors, data.inspectorId]);

  const [selectedInspectorId, setSelectedInspectorId] = useState<string>(defaultInspectorId);
  const [reason, setReason] = useState("");

  // Evaluate checklist outcome dynamically across all items (same rules as InspectionRunnerView)
  const evaluation = useMemo(() => {
    const evalItems =
      data.templateItems.length > 0 ? data.templateItems : items.map((t) => t.item);
    if ((data.roundNo ?? 1) > 1) {
      const res: UnitResult = reworkResult(
        Object.fromEntries(
          Object.entries(answersByItem).map(([k, v]) => [
            Number(k),
            { status: v.status ?? "NORMAL" },
          ]),
        ),
      );
      const baseEval = evalUnitResult(evalItems, answersByItem, { role: data.role ?? "QC" });
      return { ...baseEval, result: res };
    }
    return evalUnitResult(evalItems, answersByItem, { role: data.role ?? "QC" });
  }, [data.templateItems, data.roundNo, data.role, items, answersByItem]);

  const recommendedDecision: DecisionKind = useMemo(
    () =>
      outcomeToAdminDecision(
        evaluation.result,
        evaluation.result === "NOT_PASSED"
          ? (data.currentAction ?? evaluation.suggestedAction ?? "REWORK")
          : null,
        evaluation.suggestedAction,
      ),
    [evaluation.result, evaluation.suggestedAction, data.currentAction],
  );

  const [decision, setDecision] = useState<AdminDecisionKind>(recommendedDecision);
  const [userOverrodeDecision, setUserOverrodeDecision] = useState(false);

  // Keep decision synced to checklist recommendation until Admin explicitly picks a decision card
  const effectiveDecision = userOverrodeDecision ? decision : recommendedDecision;

  const modifiedItems = useMemo(
    () => items.filter((t) => isTopicModified(t, answersByItem[t.itemId])),
    [items, answersByItem],
  );
  const hasAnyEdits = modifiedItems.length > 0 || unitPhotosTouched;

  // Register live "กำลังแก้ไขโดย Admin" session on mount & heartbeat every 10 minutes
  const postSessionMode = useCallback(
    async (mode: "begin_edit" | "cancel_edit", keepalive = false) => {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode }),
          keepalive,
        });
        if (res.ok) {
          setSessionActive(mode === "begin_edit");
        }
      } catch {
        // Non-blocking session status indicator
      }
    },
    [url],
  );

  useEffect(() => {
    if (!data.canEdit) return;
    let cancelled = false;
    function pingBeginEdit() {
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "begin_edit" }),
      })
        .then((res) => {
          if (!cancelled && res.ok) {
            setSessionActive(true);
          }
        })
        .catch(() => {
          // Non-blocking session status indicator
        });
    }
    pingBeginEdit();
    const timer = window.setInterval(() => {
      if (!submittedOkRef.current) pingBeginEdit();
    }, 10 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [data.canEdit, url]);

  useEffect(() => {
    if (!hasAnyEdits) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [hasAnyEdits]);

  const activeIndex = Math.max(0, Math.min(index, Math.max(0, items.length - 1)));
  const topic = items[activeIndex];
  const currentAnswer = topic ? answersByItem[topic.itemId] : undefined;

  function updateTopicAnswer(itemId: number, next: ItemAnswer, nextChecks?: Record<string, DefectCheckChoice>) {
    setAnswersByItem((prev) => ({ ...prev, [itemId]: next }));
    if (nextChecks) {
      setChecksByItem((prev) => ({ ...prev, [itemId]: nextChecks }));
    }
    setSubmitError(null);
  }

  function resetSingleTopic(t: CorrectionItem) {
    triggerHaptic("tap");
    setAnswersByItem((prev) => ({ ...prev, [t.itemId]: buildInitialAnswer(t) }));
    setChecksByItem((prev) => ({ ...prev, [t.itemId]: buildInitialChecks(t) }));
  }

  function jumpToStep(targetIdx: number) {
    if (submitting) return;
    triggerHaptic("tap");
    setStage("checklist");
    setIndex(targetIdx);
    window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
  }

  async function handleExitWithoutSaving() {
    if (submitting) return;
    if (
      hasAnyEdits &&
      !(await confirm({
        title: "ยกเลิกการแก้ไขและออกจากหน้านี้?",
        description: `คุณแก้ไขไว้ ${modifiedItems.length} หัวข้อ การเปลี่ยนแปลงที่ยังไม่ยืนยันจะถูกยกเลิก และสถานะ "กำลังแก้ไขโดย Admin" จะถูกเคลียร์กลับเป็นปกติ`,
        confirmLabel: "ยกเลิกการแก้ไข",
        tone: "warning",
      }))
    ) {
      return;
    }
    await postSessionMode("cancel_edit", true);
    invalidateApiReads();
    router.push(back);
  }

  async function handleAttachTopicPhotos(t: CorrectionItem, e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setUploadingPhoto(true);
    try {
      const compressed = await Promise.all(files.slice(0, 6).map(compressImageFileToDataUri));
      const existing = answersByItem[t.itemId] ?? buildInitialAnswer(t);
      const added: InspectionPhoto[] = compressed.map((uri) => ({
        uri,
        timestamp: new Date().toISOString(),
        scope: "TOPIC",
      }));
      updateTopicAnswer(t.itemId, {
        ...existing,
        photos: [...(existing.photos ?? []), ...added].slice(0, 12),
      });
      triggerHaptic("tap");
    } finally {
      setUploadingPhoto(false);
    }
  }

  function handleRemoveTopicPhoto(t: CorrectionItem, photoIdx: number) {
    const existing = answersByItem[t.itemId] ?? buildInitialAnswer(t);
    updateTopicAnswer(t.itemId, {
      ...existing,
      photos: (existing.photos ?? []).filter((_, idx) => idx !== photoIdx),
    });
  }

  async function handleUploadUnitSlotPhoto(slot: UnitPhotoSlot, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const uri = await compressImageFileToDataUri(file);
      setUnitPhotos((prev) => {
        const filtered = prev.filter((p) => p.slot !== slot);
        return [
          ...filtered,
          {
            slot,
            label: UNIT_PHOTO_SLOT_LABELS[slot],
            uri,
            timestamp: new Date().toISOString(),
          },
        ];
      });
      setUnitPhotosTouched(true);
      triggerHaptic("tap");
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSubmitAdminFlow() {
    if (submitting || !data.canEdit) return;
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      triggerHaptic("warn");
      setSubmitError("กรุณาระบุเหตุผลการแก้ไขหรือคำสั่งของ Admin อย่างน้อย 3 ตัวอักษร");
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const payloadItems: AdminFlowTopicInput[] = items.map((t) => {
        const ans = answersByItem[t.itemId] ?? buildInitialAnswer(t);
        const status = ans.status ?? t.status;
        return {
          itemResultId: t.id,
          itemId: t.itemId,
          status,
          value: ans.value ?? null,
          remark: ans.remark ?? null,
          naKeys: ans.naDefectKeys,
          defects:
            status === "FAIL"
              ? (ans.defects ?? []).map((d) => ({
                  itemDefectId: d.itemDefectId ?? null,
                  defectId: d.defectId,
                  measuredValue: d.measuredValue ?? null,
                  locationNote: d.locationNote ?? null,
                  causeTag: d.causeTag ?? null,
                }))
              : [],
          photos: (ans.photos ?? []).map((p) => ({
            uri: p.id && !p.uri.startsWith("data:") ? p.id : p.id ?? p.uri,
            defectId: p.defectId ?? null,
            part: p.part ?? null,
            scope: p.scope,
          })),
          video: ans.video
            ? {
                uri: ans.video.id && !ans.video.uri.startsWith("data:") ? ans.video.id : ans.video.uri,
                durationSeconds: ans.video.durationSeconds ?? 0,
              }
            : null,
          defectVideos: (ans.defectVideos ?? []).map((dv) => ({
            uri: dv.id && !dv.uri.startsWith("data:") ? dv.id : dv.uri,
            durationSeconds: dv.durationSeconds ?? 0,
            defectId: dv.defectId,
            part: dv.part ?? null,
          })),
        };
      });

      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "submit_flow",
          revision: data.revision,
          items: payloadItems,
          unitPhotos: unitPhotos.map((up) => ({
            ...up,
            uri: up.id && !up.uri.startsWith("data:") ? up.id : up.uri,
          })),
          decision: effectiveDecision,
          reason: trimmedReason,
          assignedInspectorId: effectiveDecision === "REWORK" ? selectedInspectorId || null : null,
        }),
      });

      const json = (await res.json().catch(() => null)) as {
        status?: string;
        message?: string;
      } | null;

      if (!res.ok || json?.status !== "done") {
        triggerHaptic("warn");
        setSubmitError(json?.message ?? "บันทึกคำสั่ง Admin ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
        return;
      }

      submittedOkRef.current = true;
      triggerHaptic("complete");
      notify({
        tone: effectiveDecision === "REWORK" ? "warning" : "success",
        durationMs: 5500,
        message: json.message ?? "บันทึกการแก้ไขเช็กลิสต์เรียบร้อยแล้ว",
      });
      invalidateApiReads();
      setIsSummaryOpen(false);
      router.push(back);
    } catch {
      setSubmitError("เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาตรวจสอบเครือข่ายแล้วลองอีกครั้ง");
    } finally {
      setSubmitting(false);
    }
  }

  const canChangeResult = data.canEdit && data.canChangeStatus;
  const isLastStep = activeIndex >= items.length - 1;

  return (
    <div
      style={{ animation: "none" }}
      className="mx-auto flex min-h-[calc(100dvh-8.5rem)] w-full min-w-0 max-w-2xl flex-col gap-3 overflow-x-clip p-2 pb-[calc(11rem+env(safe-area-inset-bottom))] sm:p-5 sm:pb-[calc(11rem+env(safe-area-inset-bottom))] lg:max-w-3xl"
    >
      {/* Top Floating Step Island — ALL Steps Unlocked (review mode) */}
      {items.length > 0 && (
        <InspectionStepIsland
          review
          items={items.map(({ item }) => item)}
          answers={answersByItem}
          currentIndex={activeIndex}
          onSelectStep={jumpToStep}
        />
      )}

      {/* Main Unified Runner Card */}
      <div className="min-w-0 space-y-4 rounded-3xl border border-carbon-700 bg-carbon-800 p-3.5 shadow-sm sm:p-6">
        {/* Header: Admin Live Session + Back / Summary Shortcut */}
        <header className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-ember-500/50 bg-ember-500/15 px-3 py-1 text-xs font-bold text-ember-400">
                <span className="size-2 rounded-full bg-ember-400 animate-pulse" aria-hidden="true" />
                {sessionActive ? ADMIN_STATUS_LABELS.EDITING : "โหมดแก้ไขเช็กลิสต์ (Admin)"}
              </span>
              {data.role && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                    data.role === "QA"
                      ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
                      : "border-carbon-600 bg-carbon-900 text-ti-300"
                  }`}
                >
                  {data.role} · รอบ {data.roundNo ?? 1}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleExitWithoutSaving()}
                className={secondaryButton}
              >
                ← ยกเลิก / กลับ
              </button>
              {data.canEdit && items.length > 0 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    triggerHaptic("tap");
                    setSubmitError(null);
                    setIsSummaryOpen(true);
                  }}
                  className="inline-flex min-h-10 items-center justify-center rounded-control border border-ember-500/60 bg-ember-500/15 px-3 text-xs font-bold text-ember-300 hover:bg-ember-500 hover:text-carbon-950 transition-colors cursor-pointer"
                >
                  สรุปผล &amp; ตัดสินใจ ({modifiedItems.length > 0 ? `แก้ ${modifiedItems.length}` : "พร้อมตัดสินใจ"}) →
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="wrap-anywhere font-mono text-xl font-bold tracking-tight text-ti-50 sm:text-2xl">
                Serial {data.serialPump}
              </p>
              <p className="text-xs text-ti-400">
                {data.modelCode ? `${data.modelCode} · ` : ""}
                {data.planNo ? `แผน ${data.planNo}` : ""}
                {data.woNo ? ` · ใบงาน ${data.woNo}` : ""}
                {data.inspectorName ? ` · ผู้ตรวจเดิม: ${data.inspectorName}` : ""}
              </p>
            </div>
            {data.currentResult && (
              <span
                className={`rounded-full border px-2.5 py-1 font-mono text-xs font-semibold ${
                  data.currentResult === "PASS"
                    ? "border-pass/50 bg-pass/15 text-pass"
                    : data.currentResult === "CONCESSION"
                      ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                      : "border-fail/50 bg-fail/15 text-fail"
                }`}
              >
                ผลเดิม:{" "}
                {data.currentResult === "NOT_PASSED"
                  ? `${UNIT_RESULT_LABELS.NOT_PASSED} (${data.currentAction ?? "NG"})`
                  : UNIT_RESULT_LABELS[data.currentResult]}
              </span>
            )}
          </div>

          {/* Locked Report Info Notice */}
          {data.isReportLocked && data.canEdit && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              รายงานของแผนนี้ <strong>อนุมัติและล็อกแล้ว (COMPLETED)</strong> — Admin สามารถแก้ไขและระบุเหตุผลในขั้นตอนสรุปผลเพื่อปลดล็อกและอัปเดตรายงานอัตโนมัติได้ทันที
            </div>
          )}

          {/* Superseded Round Notice */}
          {data.hasLaterInspection && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <span>
                รอบตรวจนี้มีรอบตรวจใหม่กว่าทับแล้ว (แก้ไขได้เฉพาะค่าที่วัดและหมายเหตุ หากต้องการเปลี่ยนผลตัดสินใจหรือสั่ง Rework ให้แก้ที่รอบล่าสุด)
              </span>
              {data.latestInspectionId && (
                <Link
                  href={`/inspections/${data.latestInspectionId}/correction?planId=${planId}`}
                  className="shrink-0 rounded-control bg-ember-500 px-3 py-1.5 font-bold text-carbon-950 hover:bg-ember-400"
                >
                  ไปยังรอบตรวจล่าสุด →
                </Link>
              )}
            </div>
          )}

          {!data.canEdit && (
            <p className="rounded-xl border border-fail/40 bg-fail/10 p-3 text-sm text-fail">
              แผนนี้ถูกยกเลิกแล้ว ไม่สามารถแก้ไขเช็กลิสต์ได้
            </p>
          )}

          {/* Quick Step Selector Strip (Direct Jump to Any Topic + Unit Photos Tab) */}
          {items.length > 0 && (
            <nav
              aria-label="เลือกหัวข้อเช็กลิสต์เพื่อแก้ไขทันที"
              className="space-y-2 rounded-2xl border border-carbon-700 bg-carbon-900/60 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-ti-200">
                  เลือกขั้นตอนเช็กลิสต์ได้อิสระ ({items.length} หัวข้อ)
                </span>
                <span className="font-mono text-[11px] text-ti-400">
                  {modifiedItems.length > 0 ? (
                    <strong className="text-ember-400">แก้ไขแล้ว {modifiedItems.length} หัวข้อ</strong>
                  ) : (
                    "คลิกเลขข้อเพื่อข้ามไปแก้ไข"
                  )}
                </span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
                {items.map((it, idx) => {
                  const ans = answersByItem[it.itemId];
                  const st = ans?.status ?? it.status;
                  const modified = isTopicModified(it, ans);
                  const isCurrent = stage === "checklist" && idx === activeIndex;

                  const toneClass = isCurrent
                    ? "border-ember-400 bg-ember-500 text-carbon-950 font-bold shadow-sm"
                    : st === "FAIL"
                      ? "border-fail/60 bg-fail/15 text-fail hover:border-fail"
                      : st === "NA"
                        ? "border-amber-500/50 bg-amber-500/15 text-amber-300 hover:border-amber-400"
                        : "border-pass/40 bg-pass/10 text-pass hover:border-pass";

                  return (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => jumpToStep(idx)}
                      title={`หัวข้อที่ ${it.seq}: ${it.title}`}
                      className={`relative flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-control border px-2.5 font-mono text-xs transition-all ${toneClass}`}
                    >
                      <span>{it.seq}</span>
                      <span className="text-[10px]">
                        {st === "FAIL" ? "✕" : st === "NA" ? "⊘" : "✓"}
                      </span>
                      {modified && (
                        <span
                          title="มีการแก้ไขในหัวข้อนี้"
                          className="absolute -right-1 -top-1 size-2.5 rounded-full border border-carbon-900 bg-amber-400"
                        />
                      )}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic("tap");
                    setStage("unit-photos");
                    window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
                  }}
                  className={`relative flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-control border px-3 text-xs font-semibold transition-all ${
                    stage === "unit-photos"
                      ? "border-ember-400 bg-ember-500 text-carbon-950 font-bold"
                      : "border-carbon-600 bg-carbon-800 text-ti-200 hover:border-ti-400"
                  }`}
                >
                  <span>รูปตัวเครื่อง ({unitPhotos.length})</span>
                  {unitPhotosTouched && (
                    <span className="size-2 rounded-full bg-amber-400" aria-hidden="true" />
                  )}
                </button>
              </div>
            </nav>
          )}
        </header>

        {error && <LoadError message={error} onRetry={reload} />}

        {/* STAGE A: CHECKLIST TOPIC EDITOR */}
        {stage === "checklist" && topic && currentAnswer && (
          <CorrectionStepEditor
            key={topic.id}
            topic={topic}
            data={data}
            answer={currentAnswer}
            checks={checksByItem[topic.itemId] ?? buildInitialChecks(topic)}
            isModified={isTopicModified(topic, currentAnswer)}
            canChangeResult={canChangeResult}
            busy={submitting || loading || uploadingPhoto}
            noMotion={noMotion}
            onChange={(nextAns, nextChecks) => updateTopicAnswer(topic.itemId, nextAns, nextChecks)}
            onResetTopic={() => resetSingleTopic(topic)}
            onAttachPhotos={(e) => void handleAttachTopicPhotos(topic, e)}
            onRemovePhoto={(photoIdx) => handleRemoveTopicPhoto(topic, photoIdx)}
          />
        )}

        {/* STAGE B: UNIT WALKAROUND PHOTOS (OPTIONAL UPLOAD / REPLACE) */}
        {stage === "unit-photos" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-carbon-700 pb-3">
              <div>
                <p className="text-xs font-semibold text-ember-400">หลักฐานภาพรวมตัวเครื่อง (ไม่บังคับ)</p>
                <h2 className="text-base font-bold text-ti-50">
                  ภาพถ่ายรอบตัวเครื่อง ({unitPhotos.length} รูป)
                </h2>
                <p className="text-xs text-ti-400">
                  Admin สามารถอัปโหลดรูปเพิ่มเติมหรือเปลี่ยนรูปแต่ละมุมได้ หรือข้ามไปหน้าสรุปผลเพื่อสั่งการได้ทันที
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {UNIT_PHOTO_SLOTS.map((slot) => {
                const existing = unitPhotos.find((p) => p.slot === slot);
                return (
                  <div
                    key={slot}
                    className="flex flex-col justify-between overflow-hidden rounded-2xl border border-carbon-700 bg-carbon-900/70 p-2.5 space-y-2"
                  >
                    <div className="space-y-1">
                      <span className="block truncate text-xs font-semibold text-ti-100">
                        {UNIT_PHOTO_SLOT_LABELS[slot]}
                      </span>
                      <div className="aspect-[4/3] w-full overflow-hidden rounded-xl border border-carbon-700 bg-carbon-950 flex items-center justify-center">
                        {existing ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={existing.uri}
                            alt={existing.label}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span className="text-[11px] text-ti-500">ยังไม่มีรูปมุมนี้</span>
                        )}
                      </div>
                    </div>
                    {data.canEdit && (
                      <label className="inline-flex h-8 w-full cursor-pointer items-center justify-center rounded-control border border-carbon-600 bg-carbon-800 px-2 text-[11px] font-semibold text-ti-200 hover:border-ember-400 hover:text-ember-300">
                        <span>{existing ? "เปลี่ยนรูป" : "+ อัปโหลดรูป"}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          disabled={uploadingPhoto || submitting}
                          onChange={(e) => void handleUploadUnitSlotPhoto(slot, e)}
                        />
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {items.length === 0 && (
          <p className="text-sm text-ti-300">ไม่มีคำตอบเช็กลิสต์ที่บันทึกไว้สำหรับรายการนี้</p>
        )}
      </div>

      {/* Previous Correction Audit Trail */}
      {data.history.length > 0 && (
        <details className="rounded-2xl border border-carbon-700 bg-carbon-800 p-4">
          <summary className="cursor-pointer text-sm font-semibold text-ti-100">
            ประวัติการแก้ไขและคำสั่ง Admin ก่อนหน้า ({data.history.length})
          </summary>
          <ul className="mt-3 divide-y divide-carbon-700">
            {data.history.map((row) => (
              <li key={row.id} className="space-y-1 py-2.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-ti-100">
                    {row.actor} · {when.format(new Date(row.at))}
                  </p>
                  {row.decision && ADMIN_DECISION_LABELS[row.decision] && (
                    <span className="rounded-full border border-ember-500/40 bg-ember-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-ember-300">
                      {ADMIN_DECISION_LABELS[row.decision]}
                    </span>
                  )}
                </div>
                <p className="text-xs text-ti-400">{row.itemTitle}</p>
                <p className="whitespace-pre-wrap break-words text-ti-200">{row.reason}</p>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Bottom Sticky Navigation & Final Decision Dock */}
      {items.length > 0 && (
        <InspectionTopicDock keepVisible>
          <div className="inspection-glass-surface pointer-events-auto mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-2 rounded-3xl border border-carbon-700/70 p-3 sm:p-4 lg:max-w-3xl">
            <div className="flex items-center gap-2">
              {stage === "unit-photos" ? (
                <button
                  type="button"
                  onClick={() => jumpToStep(items.length - 1)}
                  disabled={submitting}
                  className={secondaryButton}
                >
                  ← กลับหัวข้อที่ {items.length}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => jumpToStep(activeIndex - 1)}
                    disabled={submitting || activeIndex === 0}
                    className={secondaryButton}
                  >
                    ← ก่อนหน้า
                  </button>
                  {!isLastStep ? (
                    <button
                      type="button"
                      onClick={() => jumpToStep(activeIndex + 1)}
                      disabled={submitting}
                      className={secondaryButton}
                    >
                      ถัดไป ({activeIndex + 2}/{items.length}) →
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic("tap");
                        setStage("unit-photos");
                        window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
                      }}
                      disabled={submitting}
                      className={secondaryButton}
                    >
                      รูปตัวเครื่อง →
                    </button>
                  )}
                </>
              )}
            </div>

            {data.canEdit && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  triggerHaptic("complete");
                  setSubmitError(null);
                  setIsSummaryOpen(true);
                }}
                className="app-primary-action min-h-11 flex-1 cursor-pointer rounded-control bg-ember-500 px-4 py-2 text-sm font-bold text-carbon-950 shadow-sm hover:bg-ember-400 disabled:opacity-50 sm:flex-none"
              >
                ขั้นตอนสุดท้าย · สรุปผล &amp; ตัดสินใจ →
              </button>
            )}
          </div>
        </InspectionTopicDock>
      )}

      {/* FINAL STEP: ADMIN SUMMARY & DECISION MODAL (Pass / Concession / Rework / Reject) */}
      {isSummaryOpen && (
        <AdminDecisionSummaryModal
          data={data}
          items={items}
          answers={answersByItem}
          modifiedItems={modifiedItems}
          evaluationResult={evaluation.result}
          evaluationReason={evaluation.reason}
          allDefects={evaluation.allDefects}
          recommendedDecision={recommendedDecision}
          decision={effectiveDecision}
          onSelectDecision={(next) => {
            triggerHaptic("tap");
            setDecision(next);
            setUserOverrodeDecision(true);
            setSubmitError(null);
          }}
          selectedInspectorId={selectedInspectorId}
          onSelectInspector={setSelectedInspectorId}
          reason={reason}
          onReasonChange={(val) => {
            setReason(val);
            if (submitError) setSubmitError(null);
          }}
          submitting={submitting}
          errorMessage={submitError}
          onClose={() => {
            if (!submitting) setIsSummaryOpen(false);
          }}
          onConfirm={() => void handleSubmitAdminFlow()}
          onJumpToTopic={(itemId) => {
            const idx = items.findIndex((t) => t.itemId === itemId);
            if (idx >= 0) {
              setIsSummaryOpen(false);
              jumpToStep(idx);
            }
          }}
        />
      )}
    </div>
  );
}

function CorrectionStepEditor({
  topic,
  data,
  answer,
  checks,
  isModified,
  canChangeResult,
  busy,
  noMotion,
  onChange,
  onResetTopic,
  onAttachPhotos,
  onRemovePhoto,
}: {
  topic: CorrectionItem;
  data: CorrectionData;
  answer: ItemAnswer;
  checks: Record<string, DefectCheckChoice>;
  isModified: boolean;
  canChangeResult: boolean;
  busy: boolean;
  noMotion: boolean;
  onChange: (nextAnswer: ItemAnswer, nextChecks?: Record<string, DefectCheckChoice>) => void;
  onResetTopic: () => void;
  onAttachPhotos: (e: ChangeEvent<HTMLInputElement>) => void;
  onRemovePhoto: (idx: number) => void;
}) {
  const bindings = useMemo(
    () => [
      ...topic.bindings,
      ...topic.findings.filter((f) => !topic.bindings.some((b) => matchesDefect(f, b))),
    ],
    [topic.bindings, topic.findings],
  );
  const defects = answer.defects ?? [];
  const needsUnboundDefect = answer.status === "FAIL" && bindings.length === 0;
  const photos = answer.photos ?? [];

  function selectTopLevelStatus(status: CorrectionItem["status"]) {
    if (!canChangeResult || busy || status === answer.status) return;
    triggerHaptic("tap");
    onChange({
      ...answer,
      status,
      defects: status === "FAIL" ? (defects.length > 0 ? defects : topic.findings) : [],
    });
  }

  return (
    <div id="inspection-step-panel" aria-label={topic.title} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-carbon-700/80 pb-2.5">
        <div>
          <span className="font-mono text-xs font-semibold text-ember-400">
            หัวข้อที่ {topic.seq} / {data.items.length}
          </span>
          <h2 className="text-base font-bold text-ti-50 sm:text-lg">{topic.title}</h2>
        </div>
        {isModified && data.canEdit && (
          <button
            type="button"
            disabled={busy}
            onClick={onResetTopic}
            className="rounded-control border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
          >
            ↺ คืนค่าเดิมของหัวข้อนี้
          </button>
        )}
      </div>

      <fieldset disabled={busy || !data.canEdit} className="min-w-0 space-y-4">
        {bindings.length > 0 ? (
          <>
            {topic.item.referenceImage ? (
              <InspectionIntroMedia
                item={topic.item}
                status={answer.status}
                totalSteps={data.items.length}
                referenceImage={topic.item.referenceImage}
                noMotion={noMotion}
              />
            ) : (
              <StepMinimalAnimation
                item={topic.item}
                status={answer.status}
                totalSteps={data.items.length}
              />
            )}

            <TopicDefectChecklist
              item={topic.item}
              answer={answer}
              availableDefects={bindings}
              checks={checks}
              onChecksChange={(updated, nextAnswer) => {
                const choiceChanged = Object.keys(updated).some((k) => updated[k] !== checks[k]);
                if (choiceChanged && !canChangeResult) return;
                // Preserve existing measuredValue when re-selecting a previously saved defect
                const mergedDefects = nextAnswer.defects?.map((finding) => {
                  const currentMatch = defects.find((c) => matchesDefect(c, finding));
                  if (currentMatch) return { ...finding, measuredValue: currentMatch.measuredValue };
                  const origMatch = topic.findings.find((s) => matchesDefect(s, finding));
                  return origMatch
                    ? { ...finding, measuredValue: origMatch.measuredValue }
                    : finding;
                });
                onChange({ ...nextAnswer, photos: answer.photos, video: answer.video, defects: mergedDefects }, updated);
              }}
              modelCode={data.modelCode}
              pressureSpecs={data.pressureSpecs}
              correction={{
                lockChoices: !canChangeResult,
                lockMeasurements: !data.canEdit || busy || !data.canEditMeasurements,
                renderCorrectionFields: (_key, finding) => {
                  if (!finding || (!finding.requiresValue && finding.measuredValue == null)) {
                    return null;
                  }
                  return (
                    <label className="mt-2.5 block space-y-1 text-xs text-ti-200">
                      <span>ค่าที่วัดได้ {finding.requiresValue ? "*" : "(ถ้ามี)"}</span>
                      <input
                        readOnly={!data.canEditMeasurements}
                        maxLength={100}
                        value={finding.measuredValue ?? ""}
                        placeholder={finding.valueHint ?? "ระบุค่าที่วัดได้..."}
                        className={inputClass}
                        onChange={(event) =>
                          onChange({
                            ...answer,
                            defects: defects.map((d) =>
                              matchesDefect(d, finding)
                                ? { ...d, measuredValue: event.target.value }
                                : d,
                            ),
                          })
                        }
                      />
                    </label>
                  );
                },
              }}
            />
          </>
        ) : (
          <>
            <ChecklistItemCard
              item={topic.item}
              answer={answer}
              totalSteps={data.items.length}
              availableDefects={[]}
              modelCode={data.modelCode}
              pressureSpecs={data.pressureSpecs}
              onAnswerChange={(next) =>
                onChange({ ...next, photos: answer.photos, video: answer.video })
              }
              correction
            />
            <InspectionResultChoices
              status={answer.status}
              disabled={!canChangeResult}
              onPass={() => selectTopLevelStatus("NORMAL")}
              onFail={() => selectTopLevelStatus("FAIL")}
              onNA={() => selectTopLevelStatus("NA")}
            />
          </>
        )}

        {needsUnboundDefect && (
          <div className="rounded-2xl border border-carbon-600 bg-carbon-900/60 p-3.5 space-y-2">
            <label className="block space-y-1 text-xs font-semibold text-ti-200">
              <span>เลือกอาการความบกพร่องที่ตรวจพบ</span>
              <select
                className={inputClass}
                value={defects[0]?.defectId ?? ""}
                onChange={(event) => {
                  const chosen = COMMON_STANDARD_DEFECTS.find(
                    (f) => f.defectId === Number(event.target.value),
                  );
                  if (chosen) {
                    onChange({
                      ...answer,
                      defects: [{ ...chosen, part: null } as SelectedDefect],
                    });
                  }
                }}
              >
                <option value="" disabled>
                  -- เลือกอาการ --
                </option>
                {COMMON_STANDARD_DEFECTS.map((finding) => (
                  <option key={finding.defectId} value={finding.defectId}>
                    {finding.nameTh}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {(topic.inputType === "SELECT" ||
          topic.inputType === "NUMBER" ||
          topic.inputType === "TEXT" ||
          (topic.inputType === "PASS_FAIL" && !topic.bindings.length && topic.value)) && (
          <label className="block space-y-1 text-xs font-semibold text-ti-200">
            <span>ค่าที่บันทึกในหัวข้อนี้</span>
            <input
              value={answer.value ?? ""}
              maxLength={500}
              placeholder="กรอกค่าที่ต้องการแก้ไข..."
              onChange={(event) => onChange({ ...answer, value: event.target.value })}
              className={inputClass}
            />
          </label>
        )}

        <label className="block space-y-1 text-xs font-semibold text-ti-200">
          <span>หมายเหตุหัวข้อนี้ (ไม่บังคับ)</span>
          <input
            value={answer.remark ?? ""}
            maxLength={500}
            placeholder="ระบุหมายเหตุเพิ่มเติมของหัวข้อนี้ (ถ้ามี)..."
            onChange={(event) => onChange({ ...answer, remark: event.target.value })}
            className={inputClass}
          />
        </label>

        {/* Evidence Gallery + Optional Desktop/Mobile Photo Upload */}
        <section className="space-y-2.5 rounded-2xl border border-carbon-700 bg-carbon-900/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-ti-100">
                รูปภาพและวิดีโอหลักฐานของหัวข้อนี้ ({photos.length} รูป)
              </h3>
              <p className="text-[11px] text-ti-400">
                ไม่บังคับถ่ายสด — Admin สามารถอัปโหลดรูปเพิ่มเติมหรือคงรูปเดิมไว้ได้
              </p>
            </div>
            {data.canEdit && (
              <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-control border border-carbon-600 bg-carbon-800 px-3 text-xs font-semibold text-ti-100 hover:border-ember-400 hover:text-ember-300">
                <span>+ แนบรูปเพิ่ม</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  disabled={busy}
                  onChange={onAttachPhotos}
                />
              </label>
            )}
          </div>

          {photos.length > 0 && (
            <div className="flex flex-wrap gap-2.5 pt-1">
              {photos.map((photo, idx) => (
                <div
                  key={photo.id ?? `${idx}-${photo.uri.slice(0, 24)}`}
                  className="group relative size-20 overflow-hidden rounded-xl border border-carbon-600 bg-carbon-950"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.uri}
                    alt={`รูปหลักฐาน ${idx + 1}`}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  {data.canEdit && (
                    <button
                      type="button"
                      onClick={() => onRemovePhoto(idx)}
                      aria-label={`ลบรูปที่ ${idx + 1}`}
                      className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-black/80 text-[10px] font-bold text-white hover:bg-fail cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {answer.video && (
            <video
              src={answer.video.uri}
              controls
              preload="none"
              className="mt-2 max-h-56 rounded-xl border border-carbon-700"
            />
          )}
        </section>
      </fieldset>
    </div>
  );
}

function AdminDecisionSummaryModal({
  data,
  items,
  answers,
  modifiedItems,
  evaluationResult,
  evaluationReason,
  allDefects,
  recommendedDecision,
  decision,
  onSelectDecision,
  selectedInspectorId,
  onSelectInspector,
  reason,
  onReasonChange,
  submitting,
  errorMessage,
  onClose,
  onConfirm,
  onJumpToTopic,
}: {
  data: CorrectionData;
  items: CorrectionItem[];
  answers: Record<number, ItemAnswer>;
  modifiedItems: CorrectionItem[];
  evaluationResult: UnitResult;
  evaluationReason: string;
  allDefects: SelectedDefect[];
  recommendedDecision: AdminDecisionKind;
  decision: AdminDecisionKind;
  onSelectDecision: (d: AdminDecisionKind) => void;
  selectedInspectorId: string;
  onSelectInspector: (id: string) => void;
  reason: string;
  onReasonChange: (value: string) => void;
  submitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onConfirm: () => void;
  onJumpToTopic: (itemId: number) => void;
}) {
  const [showAllTopics, setShowAllTopics] = useState(false);
  const inspectors = data.qcInspectors ?? [];

  const decisionCards: {
    kind: AdminDecisionKind;
    title: string;
    subtitle: string;
    activeClass: string;
  }[] = [
    {
      kind: "PASS",
      title: "ผ่านเกณฑ์ (Pass)",
      subtitle: "ยืนยันให้เครื่องนี้ผ่านการตรวจ",
      activeClass: "border-pass bg-pass/15 text-pass ring-2 ring-pass/30",
    },
    {
      kind: "CONCESSION",
      title: "อนุโลม (Concession)",
      subtitle: "อนุมัติผ่านแบบอนุโลมตามดุลยพินิจ",
      activeClass: "border-amber-400 bg-amber-500/15 text-amber-300 ring-2 ring-amber-400/30",
    },
    {
      kind: "REWORK",
      title: "สั่งตรวจซ้ำ (Rework)",
      subtitle: "เด้งเปิดใบงานให้ QC ตรวจเช็คอีกครั้ง",
      activeClass: "border-ember-400 bg-ember-500/20 text-ember-300 ring-2 ring-ember-400/30",
    },
    {
      kind: "REJECT",
      title: "คัดออก (Reject)",
      subtitle: "ไม่ผ่านเกณฑ์ · คัดเครื่องออก",
      activeClass: "border-fail bg-fail/15 text-fail ring-2 ring-fail/30",
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-summary-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4"
    >
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-panel border border-carbon-600 bg-carbon-800 p-4 text-ti-50 shadow-2xl space-y-4 sm:p-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-carbon-700 pb-3">
          <div>
            <span className="text-xs font-bold uppercase tracking-wide text-ember-400">
              ขั้นตอนสุดท้าย · การตัดสินใจของ Admin
            </span>
            <h2 id="admin-summary-title" className="font-mono text-lg font-bold text-ti-50">
              Serial {data.serialPump}
            </h2>
            <p className="text-xs text-ti-400">
              {modifiedItems.length > 0
                ? `แก้ไขข้อมูลเช็กลิสต์ ${modifiedItems.length} หัวข้อ (จากทั้งหมด ${items.length} หัวข้อ)`
                : `ตรวจสอบครบ ${items.length} หัวข้อ (ไม่มีการแก้ค่าในหัวข้อ แต่สั่งตัดสินใจใหม่ได้)`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="ปิดหน้าต่างสรุปผล"
            className="flex size-8 items-center justify-center rounded-control text-ti-400 hover:bg-carbon-700 hover:text-ti-50 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Checklist Computed Recommendation Banner */}
        <div
          className={`rounded-2xl border p-3.5 space-y-1 ${
            evaluationResult === "PASS"
              ? "border-pass/50 bg-pass/10"
              : evaluationResult === "CONCESSION"
                ? "border-amber-500/50 bg-amber-500/10"
                : "border-fail/50 bg-fail/10"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`font-mono text-sm font-bold ${
                evaluationResult === "PASS"
                  ? "text-pass"
                  : evaluationResult === "CONCESSION"
                    ? "text-amber-300"
                    : "text-fail"
              }`}
            >
              ผลคำนวณตามเช็กลิสต์: {UNIT_RESULT_LABELS[evaluationResult]}
            </span>
            <span className="text-[11px] text-ti-300">
              พบ Defect รวม {allDefects.length} จุด
            </span>
          </div>
          <p className="text-xs text-ti-200 leading-relaxed">{evaluationReason}</p>
        </div>

        {/* Modified Topics Diff Strip */}
        {modifiedItems.length > 0 && (
          <div className="rounded-2xl border border-ember-500/40 bg-carbon-900/70 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ember-300">
                รายการหัวข้อที่ Admin แก้ไข ({modifiedItems.length})
              </span>
              <button
                type="button"
                onClick={() => setShowAllTopics((v) => !v)}
                className="text-[11px] text-ti-300 underline hover:text-ti-50 cursor-pointer"
              >
                {showAllTopics ? "ดูเฉพาะที่แก้" : `ดูครบทั้ง ${items.length} ข้อ`}
              </button>
            </div>
            <ul className="max-h-36 space-y-1.5 overflow-y-auto pr-1 text-xs">
              {(showAllTopics ? items : modifiedItems).map((it) => {
                const nextSt = answers[it.itemId]?.status ?? it.status;
                const nextVal = answers[it.itemId]?.value;
                return (
                  <li
                    key={it.id}
                    className="flex items-center justify-between gap-2 rounded-control border border-carbon-700 bg-carbon-800/90 px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => onJumpToTopic(it.itemId)}
                      className="min-w-0 flex-1 truncate text-left font-medium text-ti-100 hover:text-ember-300 cursor-pointer"
                    >
                      {it.seq}. {it.title}
                      {nextVal ? ` (${nextVal})` : ""}
                    </button>
                    <span className="shrink-0 font-mono text-[11px] text-ti-300">
                      {it.status !== nextSt ? `${it.status} → ${nextSt}` : nextSt}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Locked Report Auto-Unlock Notice */}
        {data.isReportLocked && (
          <div className="rounded-2xl border border-amber-500/50 bg-amber-500/10 p-3 text-xs text-amber-200 leading-relaxed">
            <strong>ปลดล็อกรายงานอัตโนมัติ:</strong> รายงานแผนนี้ถูกล็อก (COMPLETED) อยู่ เมื่อกดยืนยัน ระบบจะปลดล็อกรายงานและบันทึกเหตุผลของ Admin ลงในประวัติสถานะแผนโดยอัตโนมัติ
          </div>
        )}

        {/* 4-Way Admin Final Decision Picker */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-ti-200">
              เลือกผลการตัดสินใจขั้นสุดท้ายของ Admin *
            </h3>
            {!data.canChangeStatus && (
              <span className="text-[11px] text-amber-300">ล็อกผลตัดสินใจ (มีรอบใหม่กว่าแล้ว)</span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {decisionCards.map((card) => {
              const selected = decision === card.kind;
              const isRecommended = recommendedDecision === card.kind;
              return (
                <button
                  key={card.kind}
                  type="button"
                  disabled={!data.canChangeStatus || submitting}
                  onClick={() => onSelectDecision(card.kind)}
                  className={`flex flex-col items-start gap-1 rounded-2xl border p-3 text-left transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                    selected
                      ? card.activeClass
                      : "border-carbon-700 bg-carbon-900/60 text-ti-200 hover:border-carbon-500"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="text-xs font-bold">{card.title}</span>
                    {isRecommended && (
                      <span className="rounded-full bg-carbon-800 px-2 py-0.5 text-[10px] font-semibold text-ti-300">
                        แนะนำ
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] opacity-85">{card.subtitle}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* QC Inspector Assignment (when REWORK is selected) */}
        {decision === "REWORK" && (
          <div className="rounded-2xl border border-ember-500/50 bg-ember-500/10 p-3.5 space-y-2.5">
            <label className="block space-y-1.5 text-xs">
              <span className="font-bold text-ember-300">
                เลือกผู้ตรวจ QC ที่จะให้เด้งเปิดใบงานตรวจซ้ำ (Rework) *
              </span>
              <select
                value={selectedInspectorId}
                disabled={submitting}
                onChange={(e) => onSelectInspector(e.target.value)}
                className={inputClass}
              >
                {inspectors.map((ins) => (
                  <option key={ins.id} value={ins.id}>
                    {ins.name} ({ins.code})
                    {ins.isOriginal
                      ? " · ผู้ตรวจเดิมของเครื่องนี้"
                      : ins.isWorkOrderAssignee
                        ? " · ผู้ตรวจในใบงานเดียวกัน"
                        : ""}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-[11px] text-ti-300 leading-relaxed">
              • ระบบจะเปิดใบงาน Rework และแจ้งเตือนไปยังผู้ตรวจที่เลือกทันที (ผู้ตรวจ QC คนอื่นในใบงานเดียวกันสามารถเข้าช่วยตรวจแทนได้)
              <br />• สถานะในหน้ารายงาน QA, Excel, PDF และอีเมลจะแสดง{" "}
              <strong className="text-ember-300">
                &quot;{ADMIN_STATUS_LABELS.REWORK_PENDING}&quot;
              </strong>{" "}
              จนกว่าจะตรวจซ้ำเสร็จ
            </p>
          </div>
        )}

        {/* Overall Admin Reason Input + Quick Presets */}
        <div className="space-y-2">
          <label className="block space-y-1 text-xs font-semibold text-ti-200">
            <span>เหตุผลในการแก้ไข / คำสั่งของ Admin *</span>
            <textarea
              required
              rows={3}
              maxLength={CORRECTION_REASON_LIMIT}
              value={reason}
              disabled={submitting}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="ระบุเหตุผลเพื่อให้ผู้ตรวจ หัวหน้างาน และรายงานรับทราบ..."
              className={inputClass}
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {REASON_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={submitting}
                onClick={() => onReasonChange(preset)}
                className="rounded-full border border-carbon-600 bg-carbon-900 px-2.5 py-1 text-[11px] text-ti-300 hover:border-ember-400 hover:text-ember-300 cursor-pointer"
              >
                + {preset}
              </button>
            ))}
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-control border border-fail/60 bg-fail/10 p-3 text-xs font-medium text-fail"
          >
            {errorMessage}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-col-reverse items-stretch justify-end gap-2 border-t border-carbon-700 pt-3 sm:flex-row sm:items-center">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className={secondaryButton}
          >
            กลับไปตรวจทานเช็กลิสต์
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onConfirm}
            className={`min-h-11 rounded-control px-5 text-sm font-bold shadow-md transition-all cursor-pointer disabled:opacity-50 ${
              decision === "PASS"
                ? "bg-pass text-white hover:bg-pass/90"
                : decision === "REJECT"
                  ? "bg-fail text-white hover:bg-fail/90"
                  : "app-primary-action bg-ember-500 text-carbon-950 hover:bg-ember-400"
            }`}
          >
            {submitting
              ? "กำลังบันทึกคำสั่ง Admin…"
              : decision === "REWORK"
                ? "ยืนยัน · เปิดใบงาน Rework ให้ QC"
                : `ยืนยัน · บันทึกผล (${ADMIN_DECISION_LABELS[decision]})`}
          </button>
        </div>
      </div>
    </div>
  );
}
