"use client";

import Link from "next/link";
import { confirmedDraftIndex, emptyInspectionDraft, parseInspectionDraft, resumeDraftIndex, type InspectionDraft } from "@/lib/inspections/draft";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  measureDisplayInteraction,
  useDisplayMode,
  useDisplayTransitionLock,
} from "@/lib/display-mode/store";
import {
  cancelClaimApi,
  fetchInspectionTemplate,
  submitInspectionApi,
} from "@/lib/inspections/client";
import { finishOfflineInspection, getOfflineInspection, useNetworkSync } from "@/lib/inspections/offline-sync";
import { triggerHaptic } from "@/lib/inspections/haptics";
import {
  areAllItemsDone,
  canJumpToStep,
  evalUnitResult,
  formatMissingUnitPhotosMessage,
  isItemDone,
  maxUnlockedStepIndex,
  missingUnitPhotoSlots,
  requiresUnitPhotos,
  shouldOfferUnitPhotos,
  stepAdvanceBlockReason,
} from "@/lib/inspections/rules";
import {
  INITIAL_UNIT_PHOTO_DRAFT_STATE,
  UNIT_PHOTO_DRAFT_SAVE_ERROR,
  clearUnitPhotoDraft,
  loadUnitPhotoDraft,
  persistUnitPhotoDraft,
  type UnitPhotoDraftState,
} from "@/lib/inspections/unit-photo-draft";
import type {
  InspectionTemplateData,
  StoredInspection,
} from "@/lib/inspections/store";
import type { ItemAnswer, UnitAction, UnitWalkaroundPhoto } from "@/lib/inspections/types";
import { ChecklistItemCard } from "@/components/inspections/ChecklistItemCard";
import { InspectionSummaryModal } from "@/components/inspections/InspectionSummaryModal";
import { StepMinimalAnimation } from "@/components/inspections/StepMinimalAnimation";
import { InspectionStepIsland } from "@/components/inspections/InspectionStepIsland";
import { InspectionTopicDock } from "@/components/inspections/InspectionTopicDock";
import { RunnerActionDock } from "@/components/inspections/RunnerActionDock";
import { UnitPhotosStep } from "@/components/inspections/UnitPhotosStep";
import {
  defectRowKey,
  TopicDefectChecklist,
  type DefectCheckChoice,
} from "@/components/inspections/TopicDefectChecklist";
import { useHydrated } from "@/lib/hooks/useBrowserState";

type Props = {
  id: string;
  initialInspection: StoredInspection | null;
  initialTemplate?: InspectionTemplateData | null;
  inspectorName?: string;
  onPauseOffline?: () => void;
};

function getEmptySnapshot(): string {
  return "{}";
}

function subscribeStorage(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

/**
 * Screen S06: Unified Mobile-First Inspection Runner & Checklist View.
 * Matches the single-card mobile layout with top `<` back / `ยกเลิกตรวจ` actions,
 * centered Serial & step progress, minimalist vector animation, and bottom sticky Pass/Fail buttons.
 */
export function InspectionRunnerView({
  id,
  initialInspection,
  initialTemplate,
  inspectorName,
  onPauseOffline,
}: Props) {
  useNetworkSync();
  const router = useRouter();
  const { effectiveMode, reducedMotion } = useDisplayMode();
  const noMotion = effectiveMode === "lite" || reducedMotion;

  const hydrated = useHydrated();
  const inspection = initialInspection ?? (hydrated ? getOfflineInspection(id) : null);
  const [template, setTemplate] = useState<InspectionTemplateData | null>(
    initialTemplate ?? null,
  );
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const planId = inspection?.planId;
  const role = inspection?.role;

  const draftKey = `qcheck_draft_${id}`;
  const rawDraft = useSyncExternalStore(
    subscribeStorage,
    () => {
      try { return window.localStorage.getItem(draftKey) ?? "{}"; } catch { return "{}"; }
    },
    getEmptySnapshot,
  );
  const savedState = useMemo(() => parseInspectionDraft(rawDraft), [rawDraft]);
  const savedDraft = savedState.answers;
  const [draftProgress, setDraftProgress] = useState<Pick<InspectionDraft, "currentItemId" | "confirmedItemIds"> | null>(null);
  const [stage, setStage] = useState<"welcome" | "topic-intro" | "topic-check" | "unit-photos">("welcome");
  const [unitPhotos, setUnitPhotos] = useState<UnitWalkaroundPhoto[]>([]);
  const [photoDraftState, setPhotoDraftState] = useState<UnitPhotoDraftState>(INITIAL_UNIT_PHOTO_DRAFT_STATE);
  const photoSaveSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const [defectChecksByItem, setDefectChecksByItem] = useState<
    Record<number, Record<string, DefectCheckChoice>>
  >({});
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [slideDir, setSlideDir] = useState<"next" | "prev">("next");
  const [userEdits, setUserEdits] = useState<Record<number, ItemAnswer>>({});
  const answers = useMemo(() => ({ ...savedDraft, ...userEdits }), [savedDraft, userEdits]);
  const draft: InspectionDraft = {
    ...savedState,
    ...draftProgress,
    answers,
    checksByItem: { ...savedState.checksByItem, ...defectChecksByItem },
  };
  const activeIndex = currentIndex ?? resumeDraftIndex(template?.items ?? [], draft);
  const maxConfirmedIndex = confirmedDraftIndex(template?.items ?? [], draft);
  const maxUnlocked = template?.items.length
    ? Math.min(maxConfirmedIndex, maxUnlockedStepIndex(template.items, answers))
    : 0;
  const [blockMessage, setBlockMessage] = useState<string | null>(null);
  const [blockExiting, setBlockExiting] = useState(false);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useDisplayTransitionLock(isSubmitting || cancelling, "inspection-submit");

  function dismissBlock() {
    setBlockExiting(true);
    window.setTimeout(() => {
      setBlockMessage(null);
      setBlockExiting(false);
    }, 300);
  }

  // Auto-dismiss step jump / leave guard alert banner after 5 seconds with smooth fade-out
  useEffect(() => {
    if (!blockMessage) return;
    const fadeTimer = window.setTimeout(() => {
      setBlockExiting(true);
    }, 4700);

    const removeTimer = window.setTimeout(() => {
      setBlockMessage(null);
      setBlockExiting(false);
    }, 5000);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(removeTimer);
    };
  }, [blockMessage]);

  // 1. Load template if not provided server-side
  useEffect(() => {
    if (template || !planId || !role) return;
    const request = fetchInspectionTemplate(planId, role, id);
    let cancelled = false;

    async function load() {
      try {
        const data = await request;
        if (!cancelled) {
          setTemplate(data);
        }
      } catch (error) {
        if (!cancelled) setTemplateError(error instanceof Error ? error.message : "โหลดแบบตรวจไม่สำเร็จ");
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [planId, role, template, attempt, id]);

  // 2. Listen for TopAppBar `พัก / ยกเลิกตรวจ` action
  useEffect(() => {
    function onCancel() {
      setCancelError(null);
      setConfirmCancel(true);
    }

    window.addEventListener("qcheck:runner-cancel", onCancel);
    return () => {
      window.removeEventListener("qcheck:runner-cancel", onCancel);
    };
  }, []);

  // 3. Load saved unit walkaround photos draft from IndexedDB
  useEffect(() => {
    let cancelled = false;
    void loadUnitPhotoDraft(id).then((loaded) => {
      if (!cancelled && loaded.length > 0) {
        setUnitPhotos(loaded);
        setPhotoDraftState({
          status: "saved",
          savedSlots: loaded.map((p) => p.slot),
          errorMessage: null,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function persistPhotos(next: UnitWalkaroundPhoto[]): Promise<boolean> {
    const seq = ++photoSaveSeqRef.current;
    const prevSaved = photoDraftState.savedSlots;
    setPhotoDraftState((prev) => ({
      status: next.length > 0 ? "saving" : "idle",
      savedSlots: prev.savedSlots.filter((slot) => next.some((p) => p.slot === slot)),
      errorMessage: null,
    }));

    const result = await persistUnitPhotoDraft(id, next, prevSaved);
    if (seq === photoSaveSeqRef.current) {
      setPhotoDraftState(result.state);
    }
    return result.ok;
  }

  function handleUnitPhotosChange(next: UnitWalkaroundPhoto[]): Promise<boolean> {
    setUnitPhotos(next);
    return persistPhotos(next);
  }

  function handleRetryPhotoDraft(): Promise<boolean> {
    return persistPhotos(unitPhotos);
  }

  function saveDraft(next: InspectionDraft) {
    setDraftProgress({ currentItemId: next.currentItemId, confirmedItemIds: next.confirmedItemIds });
    try {
      localStorage.setItem(draftKey, JSON.stringify(next));
      return true;
    } catch {
      setBlockMessage("บันทึกฉบับร่างไม่สำเร็จ พื้นที่บนอุปกรณ์อาจเต็ม กรุณาอย่าเพิ่งปิดหน้านี้");
      return false;
    }
  }

  function handleAnswerChange(itemId: number, answer: ItemAnswer, checks?: Record<string, DefectCheckChoice>) {
    setCurrentIndex(activeIndex);
    setUserEdits((prev) => ({ ...prev, [itemId]: answer }));
    setBlockMessage(null);
    const nextChecks = checks ? { ...draft.checksByItem, [itemId]: checks } : draft.checksByItem;
    if (checks) setDefectChecksByItem(nextChecks);
    saveDraft({
      ...draft,
      answers: { ...answers, [itemId]: answer },
      checksByItem: nextChecks,
      currentItemId: itemId,
      confirmedItemIds: draft.confirmedItemIds.filter((confirmedId) => confirmedId !== itemId),
    });
  }

  function handleClearDraft() {
    setUserEdits({});
    setDefectChecksByItem({});
    setDraftProgress(emptyInspectionDraft());
    setCurrentIndex(0);
    setUnitPhotos([]);
    setPhotoDraftState(INITIAL_UNIT_PHOTO_DRAFT_STATE);
    void clearUnitPhotoDraft(id);
    try {
      localStorage.removeItem(draftKey);
    } catch {
      // Ignore
    }
  }

  async function handlePauseInspection() {
    if (!saveDraft(draft)) {
      setCancelError("บันทึกร่างไม่สำเร็จ กรุณาตรวจสอบพื้นที่บนเครื่อง");
      return;
    }
    if (unitPhotos.length > 0 && photoDraftState.status !== "saved") {
      const savedPhotos = await persistPhotos(unitPhotos);
      if (!savedPhotos) {
        setCancelError(`${UNIT_PHOTO_DRAFT_SAVE_ERROR} กรุณาลองบันทึกอีกครั้งก่อนออกจากหน้านี้`);
        return;
      }
    }
    if (onPauseOffline) { onPauseOffline(); return; }
    router.push(inspection?.role === "QA" ? "/qa-queue" : "/jobs");
  }

  async function handleReleaseClaim() {
    if (!inspection) return;
    setCancelling(true);
    try {
      setCancelError(null);
      const response = await cancelClaimApi(inspection.id);
      if (response.status !== "cancelled") {
        setCancelError(response.message);
        return;
      }
      finishOfflineInspection(inspection.id, "CANCELLED");
      handleClearDraft();
      router.push(inspection.role === "QA" ? "/qa-queue" : "/jobs");
    } catch {
      setCancelError("ยังยืนยันการคืนเครื่องไม่ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง");
    } finally {
      setCancelling(false);
    }
  }

  const leaveDialog = confirmCancel && inspection && (
    <div
      role="alertdialog"
      aria-labelledby="cancel-claim-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-sm rounded-2xl border border-carbon-600 bg-carbon-800 p-5 space-y-4 shadow-xl">
        <h2 id="cancel-claim-title" className="text-base font-bold text-ti-50">
          พักการตรวจ (บันทึกร่าง)?
        </h2>
        <p className="text-xs text-ti-200 leading-relaxed">
          ระบบบันทึกข้อมูลและรูปถ่ายที่ตรวจไว้แล้ว คุณสามารถกลับมาตรวจเครื่อง{" "}
          <span className="font-mono font-medium text-ember-400">
            {inspection.serialPump}
          </span>{" "}
          ต่อได้จากหน้ารวมงาน
        </p>
        {cancelError && <p role="alert" className="text-sm text-fail">{cancelError}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={cancelling}
            onClick={() => setConfirmCancel(false)}
            className="h-10 rounded-xl border border-ti-600 px-3.5 text-xs text-ti-200 hover:border-ti-400"
          >
            ตรวจต่อ
          </button>
          <button
            type="button"
            disabled={cancelling}
            onClick={() => void handlePauseInspection()}
            className="h-10 rounded-xl bg-ember-500 hover:bg-ember-400 px-4 text-xs font-semibold text-white shadow-sm"
          >
            บันทึกร่าง & กลับหน้ารวมงาน
          </button>
        </div>
        <div className="pt-2 border-t border-carbon-700/60 text-center">
          <button
            type="button"
            onClick={handleReleaseClaim}
            disabled={cancelling}
            className="text-[11px] text-fail/80 hover:text-fail underline underline-offset-2"
          >
            {cancelling ? "กำลังคืนเครื่อง…" : "ยกเลิกและคืนเครื่องนี้เข้าใบงาน"}
          </button>
        </div>
      </div>
    </div>
  );

  if (!inspection) {
    return (
      <div className="min-w-0 w-full space-y-5 p-4 sm:p-6 max-w-xl lg:max-w-none mx-auto">
        <div className="rounded-3xl border border-carbon-700 bg-carbon-800 p-6 space-y-3 text-center">
          <h1 className="text-base font-medium text-ti-100">ไม่พบรายการตรวจนี้</h1>
          <p className="text-xs text-ti-400">
            อาจถูกยกเลิกแล้ว หรือยังไม่ได้บันทึกลงในระบบ
          </p>
          <Link
            href="/jobs"
            className="inline-flex rounded-control border border-ti-600 bg-carbon-800 px-3 py-1.5 text-xs text-ti-200 hover:border-ti-400"
          >
            กลับหน้ารวมงาน
          </Link>
        </div>
      </div>
    );
  }

  if (!template) {
    return (
      <div className="min-w-0 w-full space-y-4 p-4 sm:p-6 max-w-xl lg:max-w-none mx-auto">
        <div className="rounded-3xl border border-carbon-700 bg-carbon-800 p-12 text-center text-ti-400 text-sm">
          {leaveDialog}
          {templateError ? (
            <div role="alert" className="space-y-3">
              <p>โหลดแบบตรวจไม่สำเร็จ · {templateError}</p>
              <button type="button" className="rounded-control border px-4 py-2" onClick={() => {
                setTemplateError(null);
                setAttempt((value) => value + 1);
              }}>ลองโหลดแบบตรวจอีกครั้ง</button>
            </div>
          ) : "กำลังโหลดแบบตรวจ…"}
        </div>
      </div>
    );
  }

  const items = template.items;
  const total = items.length;
  const currentItem = items[activeIndex] ?? items[0];
  const currentAnswer = currentItem ? answers[currentItem.id] : undefined;
  const isLast = activeIndex === total - 1;
  const isCurrentStepDone = currentItem ? isItemDone(currentItem, currentAnswer) : false;

  const answeredCount = items.filter((item) => draft.confirmedItemIds.includes(item.id) && isItemDone(item, answers[item.id])).length;
  const percent = total > 0 ? Math.round((answeredCount / total) * 100) : 0;
  const allDone = areAllItemsDone(items, answers);

  const evaluation = evalUnitResult(items, answers, { role: inspection.role });
  const offerUnitPhotos = shouldOfferUnitPhotos(evaluation.result);
  const requireUnitPhotos = requiresUnitPhotos(evaluation.result, inspection.role);
  const missingUnitSlots = missingUnitPhotoSlots(evaluation.result, unitPhotos, inspection.role);
  const missingUnitPhotosMsg = formatMissingUnitPhotosMessage(missingUnitSlots);
  const resolvedInspectorName = inspectorName || inspection.inspectorName || "ผู้ตรวจ";

  function handleSelectStep(targetIndex: number) {
    if (targetIndex === activeIndex && stage === "topic-check") return;
    measureDisplayInteraction();
    const check = canJumpToStep(items, answers, activeIndex, targetIndex, { maxUnlocked });
    if (!check.allowed) {
      triggerHaptic("warn");
      setBlockMessage(check.reason);
      return;
    }
    triggerHaptic("tap");
    setBlockMessage(null);
    setSlideDir(targetIndex >= activeIndex ? "next" : "prev");
    if (!saveDraft({ ...draft, currentItemId: items[targetIndex].id })) return;
    setCurrentIndex(targetIndex);
    const targetItem = items[targetIndex];
    const targetDone = targetItem ? isItemDone(targetItem, answers[targetItem.id]) : false;
    setStage(targetDone ? "topic-check" : "topic-intro");
    window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
  }

  function advanceOrOpenSummary() {
    const nextIdx = activeIndex + 1;
    if (!saveDraft({
      ...draft,
      currentItemId: isLast ? currentItem.id : items[nextIdx].id,
      confirmedItemIds: [...new Set([...draft.confirmedItemIds, currentItem.id])],
    })) return;
    if (isLast) {
      if (offerUnitPhotos) {
        triggerHaptic("tap");
        setStage("unit-photos");
        window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
      } else {
        triggerHaptic("complete");
        setIsSummaryOpen(true);
      }
    } else {
      triggerHaptic("tap");
      setSlideDir("next");
      setCurrentIndex(nextIdx);
      setStage("topic-intro");
      window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
    }
  }

  function handleNext() {
    if (!currentItem) return;
    measureDisplayInteraction();

    const reason = stepAdvanceBlockReason(currentItem, currentAnswer);
    if (reason) {
      triggerHaptic("warn");
      setBlockMessage(reason);
      return;
    }

    setBlockMessage(null);
    advanceOrOpenSummary();
  }

  function handleSelectPass() {
    if (!currentItem) return;
    measureDisplayInteraction();
    const nextAnswer: ItemAnswer = {
      status: "NORMAL",
      value: currentAnswer?.value ?? null,
      defects: [],
      photos: [],
      video: null,
      remark: "",
    };
    handleAnswerChange(currentItem.id, nextAnswer);

    triggerHaptic("tap");
  }

  function handleSelectFail() {
    if (!currentItem) return;
    measureDisplayInteraction();
    triggerHaptic("warn");
    const nextAnswer: ItemAnswer = {
      ...currentAnswer,
      status: "FAIL",
    };
    handleAnswerChange(currentItem.id, nextAnswer);
  }

  function handleSelectNA() {
    if (!currentItem) return;
    measureDisplayInteraction();
    const nextAnswer: ItemAnswer = {
      status: "NA",
      defects: [],
      photos: [],
      video: null,
      remark: "N/A - ไม่มีชิ้นส่วนนี้ในรุ่นนี้",
    };
    handleAnswerChange(currentItem.id, nextAnswer);

    setBlockMessage(null);
    triggerHaptic("tap");
  }

  function handleQuickPresetSelect(preset: string) {
    if (!currentItem) return;
    const nextAnswer: ItemAnswer = {
      ...currentAnswer,
      status: currentAnswer?.status ?? "NORMAL",
      value: preset,
    };
    handleAnswerChange(currentItem.id, nextAnswer);

    triggerHaptic("tap");
  }

  async function handleSubmitInspection(decision: UnitAction | null) {
    if (!inspection || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const res = await submitInspectionApi(inspection.id, {
        planId: inspection.planId,
        workOrderId: inspection.workOrderId ?? "",
        role: inspection.role,
        answers,
        decision,
        unitPhotos: offerUnitPhotos ? unitPhotos : [],
      });

      if (res.status === "done") {
        finishOfflineInspection(inspection.id, "COMPLETED");
        handleClearDraft();
        setIsSummaryOpen(false);
        router.push(inspection.role === "QA" ? "/qa-queue" : "/jobs");
      } else {
        setSubmitError(res.message || "ไม่สามารถบันทึกผลการตรวจได้");
      }
    } catch {
      setSubmitError("เกิดข้อผิดพลาดในการเชื่อมต่อ กรุณาลองใหม่อีกครั้ง");
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  const currentDefects = currentItem ? (template.itemDefects[currentItem.id] ?? []) : [];
  const currentDefectChecks: Record<string, DefectCheckChoice> = (() => {
    if (!currentItem || currentDefects.length === 0) return {};
    const saved = draft.checksByItem[currentItem.id];
    if (saved) return saved;
    const derived: Record<string, DefectCheckChoice> = {};
    if (currentAnswer?.status === "NORMAL") {
      currentDefects.forEach((d, idx) => {
        derived[defectRowKey(d, idx)] = "PASS";
      });
    } else if (currentAnswer?.status === "NA") {
      currentDefects.forEach((d, idx) => {
        derived[defectRowKey(d, idx)] = "NA";
      });
    } else if (currentAnswer?.status === "FAIL") {
      const ngList = currentAnswer.defects ?? [];
      currentDefects.forEach((d, idx) => {
        const isNg = ngList.some(
          (f) =>
            (f.itemDefectId != null && d.itemDefectId != null && f.itemDefectId === d.itemDefectId) ||
            (f.defectId === d.defectId && (f.part ?? "") === (d.part ?? "")),
        );
        derived[defectRowKey(d, idx)] = isNg ? "NG" : "PASS";
      });
    }
    return derived;
  })();

  const currentTopicCheckedCount = currentDefects.filter((d, idx) =>
    Boolean(currentDefectChecks[defectRowKey(d, idx)]),
  ).length;
  const currentTopicAllChecked =
    currentDefects.length > 0 && currentTopicCheckedCount === currentDefects.length;
  const currentTopicBlockReason = currentItem
    ? stepAdvanceBlockReason(currentItem, currentAnswer)
    : null;
  const canFinishCurrentDefectTopic = currentTopicAllChecked && !currentTopicBlockReason;

  if (stage === "welcome") {
    return (
      <div style={{ animation: "none" }} className="min-w-0 w-full max-w-xl lg:max-w-none mx-auto flex flex-col min-h-[calc(100dvh-8.5rem)] p-3 sm:p-5 gap-4">
        <div className="rounded-3xl border border-carbon-700 bg-carbon-800 p-5 sm:p-7 space-y-5 shadow-sm">
          {leaveDialog}
          {/* Welcome Header */}
          <div className="space-y-2 text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-ember-500/40 bg-ember-500/10 px-3 py-1 text-xs font-semibold text-ember-400">
              <span>เริ่มการตรวจคุณภาพ</span>
              <span className="font-mono">· {template.template.role}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold font-mono text-ti-50 tracking-tight">
              Serial {inspection.serialPump}
            </h1>
            <p className="text-sm font-medium text-ti-200">
              {template.modelCode}
              {template.modelDescription ? ` · ${template.modelDescription}` : ""}
            </p>
            <p className="text-xs font-mono text-ti-400">
              {inspection.workOrderId
                ? `ใบงาน ${inspection.workOrderId.slice(0, 18).toUpperCase()}`
                : `แผน ${template.planNo}`}
              {` · ${template.template.name} (v${template.template.versionNo})`}
            </p>
          </div>

          {/* Progress summary if resuming */}
          {answeredCount > 0 && (
            <div className="rounded-2xl border border-pass/40 bg-pass/10 px-4 py-3 text-center space-y-1.5">
              <p className="text-xs font-semibold text-pass">
                ตรวจค้างไว้แล้ว {answeredCount} / {total} หัวข้อ ({percent}%)
              </p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-carbon-900">
                <div
                  className="h-full rounded-full bg-pass transition-all duration-300"
                  style={{ width: `${Math.max(4, percent)}%` }}
                />
              </div>
            </div>
          )}

          {/* Template Topics Overview */}
          <div className="rounded-2xl border border-carbon-700/80 bg-carbon-900/50 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ti-200">หัวข้อตรวจทั้งหมด</span>
              <span className="font-mono text-ti-400">{total} หัวข้อ</span>
            </div>
            <ol className="max-h-60 overflow-y-auto divide-y divide-carbon-700/50 pr-1 text-xs">
              {items.map((it, idx) => {
                const done = draft.confirmedItemIds.includes(it.id) && isItemDone(it, answers[it.id]);
                const defectCount = (template.itemDefects[it.id] ?? []).length;
                const isNext = idx === activeIndex;
                return (
                  <li key={it.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                          done
                            ? "bg-pass text-white"
                            : isNext
                              ? "bg-ember-500 text-carbon-950"
                              : "bg-carbon-700 text-ti-300"
                        }`}
                      >
                        {done ? "✓" : it.seq}
                      </span>
                      <span className={`truncate ${done ? "text-ti-400" : isNext ? "font-semibold text-ti-50" : "text-ti-200"}`}>
                        {it.title}
                      </span>
                    </div>
                    {defectCount > 0 && (
                      <span className="shrink-0 font-mono text-[11px] text-ti-400">
                        {defectCount} จุด
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Start Button */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={() => {
                measureDisplayInteraction();
                triggerHaptic("tap");
                setStage(currentItem && answers[currentItem.id] ? "topic-check" : "topic-intro");
                window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
              }}
              className="h-12 w-full rounded-control app-primary-action bg-ember-500 hover:bg-ember-400 text-carbon-950 text-sm sm:text-base font-bold shadow-md transition-all active:scale-[0.99] cursor-pointer"
            >
              {Object.keys(answers).length > 0
                ? `ตรวจต่อจากหัวข้อที่ ${activeIndex + 1}`
                : "เริ่มเช็คลิสต์"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    // A transformed page entrance would anchor fixed controls to the card instead of the viewport.
    <div style={{ animation: "none" }} className="min-w-0 w-full max-w-2xl lg:max-w-none mx-auto flex flex-col min-h-[calc(100dvh-8.5rem)] p-2 sm:p-5 pb-[calc(13rem+env(safe-area-inset-bottom))] sm:pb-[calc(13rem+env(safe-area-inset-bottom))] gap-3">
      <InspectionStepIsland
        items={items}
        answers={answers}
        currentIndex={activeIndex}
        maxUnlockedIndex={maxUnlocked}
        onSelectStep={handleSelectStep}
        onBlockedJump={(reason) => setBlockMessage(reason)}
        onIncompleteClick={stage === "topic-check" && currentTopicCheckedCount > 0 && !canFinishCurrentDefectTopic ? () => {
          const target = document.querySelector<HTMLElement>("[data-inspection-incomplete='true']")
            ?? document.querySelector<HTMLElement>("#inspection-step-panel");
          target?.scrollIntoView({ block: "start", behavior: noMotion ? "auto" : "smooth" });
        } : undefined}
      />
      {/* Main Unified Inspection Card */}
      <div className="rounded-3xl border border-carbon-700 bg-carbon-800 p-4 sm:p-6 space-y-3 shadow-sm">
        {/* 1. Unified Work Order, Progress Counter & Serial Header */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs font-mono">
            <span className="font-bold text-ember-500 truncate">
              {inspection.workOrderId
                ? `ใบงาน ${inspection.workOrderId.slice(0, 18).toUpperCase()}`
                : `แผนตรวจ #${inspection.planId}`}
            </span>
            <span className="text-ti-300 shrink-0">
              สำเร็จ {answeredCount}/{total} ({percent}%)
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold font-mono text-ti-50 text-center tracking-tight">
            Serial {inspection.serialPump}
          </h1>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-carbon-900">
            <div
              className="h-full rounded-full bg-gradient-to-r from-ember-500 to-pass transition-all duration-300"
              style={{ width: `${Math.max(4, percent)}%` }}
            />
          </div>
        </div>

        {/* Step Guard / Leave Block Alert Banner */}
        {blockMessage && (
          <div
            role="alert"
            className={`sticky top-40 z-10 rounded-xl border border-fail/60 bg-carbon-800 p-3 text-xs font-medium text-fail shadow-sm flex items-center justify-between gap-2 transition-all duration-300 ease-out ${
              blockExiting
                ? "opacity-0 -translate-y-2 pointer-events-none"
                : "opacity-100 translate-y-0 animate-slide-up"
            }`}
          >
            <span>{blockMessage}</span>
            <button
              type="button"
              onClick={dismissBlock}
              className="shrink-0 text-fail/80 hover:text-fail px-1 cursor-pointer"
              aria-label="ปิดข้อความแจ้งเตือน"
            >
              ✕
            </button>
          </div>
        )}

        {/* 3. Topic Intro Brief OR Topic Defect Check */}
        {currentItem && stage === "topic-intro" && (
          <div
            key={`intro-${currentItem.id}`}
            id="inspection-topic-intro"
            role="region"
            aria-label={`หัวข้อที่ ${currentItem.seq}: ${currentItem.title}`}
            className={`space-y-4 pt-1 motion-reduce:animate-none ${noMotion ? "" : slideDir === "next" ? "animate-slide-next" : "animate-slide-prev"}`}
          >
            <StepMinimalAnimation
              item={currentItem}
              status={currentAnswer?.status ?? null}
              totalSteps={total}
            />

            <div className="space-y-2 text-center px-1">
              <span className="inline-flex items-center rounded-full border border-ember-500/40 bg-ember-500/10 px-3 py-0.5 font-mono text-xs font-semibold text-ember-400">
                หัวข้อที่ {currentItem.seq} / {total}
              </span>
              <h2 className="text-lg sm:text-xl font-bold text-ti-50 leading-snug">
                {currentItem.title}
              </h2>
              {currentItem.helpText && (
                <p className="text-xs sm:text-sm text-ti-300 leading-relaxed">
                  {currentItem.helpText}
                </p>
              )}
            </div>

            {currentDefects.length > 0 && (
              <div className="rounded-2xl border border-carbon-700/80 bg-carbon-900/50 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-ti-200">จุดที่ต้องตรวจในหัวข้อนี้</span>
                  <span className="font-mono text-ti-400">{currentDefects.length} รายการ</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {currentDefects.slice(0, 6).map((d, idx) => (
                    <span
                      key={`${d.itemDefectId ?? d.defectId}-${idx}`}
                      className="rounded-lg border border-carbon-700 bg-carbon-800 px-2 py-1 text-[11px] text-ti-200"
                    >
                      {d.nameTh}
                    </span>
                  ))}
                  {currentDefects.length > 6 && (
                    <span className="rounded-lg border border-carbon-700/60 bg-carbon-900 px-2 py-1 text-[11px] font-mono text-ti-400">
                      +{currentDefects.length - 6} รายการ
                    </span>
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                measureDisplayInteraction();
                triggerHaptic("tap");
                setStage("topic-check");
                window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
              }}
              className="h-12 w-full rounded-control app-primary-action bg-ember-500 hover:bg-ember-400 text-carbon-950 text-sm sm:text-base font-bold shadow-md transition-all active:scale-[0.99] cursor-pointer"
            >
              เริ่มตรวจหัวข้อที่ {currentItem.seq}
            </button>
          </div>
        )}

        {currentItem && stage === "topic-check" && (
          <div
            key={`check-${currentItem.id}`}
            id="inspection-step-panel"
            role="region"
            aria-label={`ขั้นตอนที่ ${activeIndex + 1}: ${currentItem.title}`}
            className={`motion-reduce:animate-none ${noMotion ? "" : slideDir === "next" ? "animate-slide-next" : "animate-slide-prev"}`}
          >
            {currentDefects.length > 0 ? (
              <TopicDefectChecklist
                item={currentItem}
                answer={currentAnswer}
                availableDefects={currentDefects}
                checks={currentDefectChecks}
                onChecksChange={(nextChecks, nextAnswer) => {
                  handleAnswerChange(currentItem.id, nextAnswer, nextChecks);
                }}
                modelCode={template.modelCode}
                pressureSpecs={{
                  start: template.pressureStartBar,
                  stop: template.pressureStopBar,
                  isConcession: template.isPressureConcession,
                }}
              />
            ) : (
              <ChecklistItemCard
                item={currentItem}
                totalSteps={total}
                answer={currentAnswer}
                availableDefects={currentDefects}
                modelCode={template.modelCode}
                pressureSpecs={{
                  start: template.pressureStartBar,
                  stop: template.pressureStopBar,
                  isConcession: template.isPressureConcession,
                }}
                onAnswerChange={(ans) => handleAnswerChange(currentItem.id, ans)}
                onQuickPresetSelect={handleQuickPresetSelect}
              />
            )}
          </div>
        )}
        {stage === "unit-photos" && (
          <UnitPhotosStep
            mode="step"
            photos={unitPhotos}
            onPhotosChange={handleUnitPhotosChange}
            required={requireUnitPhotos}
            modelCode={template.modelCode}
            serialPump={inspection.serialPump}
            inspectorName={resolvedInspectorName}
            isConcession={evaluation.result === "CONCESSION"}
            savedSlots={photoDraftState.savedSlots}
            draftStatus={photoDraftState.status}
            draftError={photoDraftState.errorMessage}
            onRetrySaveDraft={handleRetryPhotoDraft}
          />
        )}
      </div>

      {stage === "unit-photos" && (
        <InspectionTopicDock keepVisible>
          <div className="inspection-glass-surface inspection-topic-dock pointer-events-auto mx-auto grid w-full max-w-2xl gap-2.5 rounded-3xl border border-carbon-700/70 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-5 sm:p-4">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-ti-100">ขั้นตอนสุดท้าย · รูปรอบตัวเครื่อง</span>
                <span className="font-mono tabular-nums text-ti-300">
                  {unitPhotos.length} รูป
                </span>
              </div>
              <p
                aria-live="polite"
                className={`text-[11px] leading-relaxed ${
                  missingUnitPhotosMsg ? "font-medium text-amber-300" : "text-pass"
                }`}
              >
                {missingUnitPhotosMsg
                  ? missingUnitPhotosMsg
                  : requireUnitPhotos
                    ? "ถ่ายครบ 4 ด้านหลักแล้ว · พร้อมดูสรุปและบันทึกผล"
                    : unitPhotos.length > 0
                      ? "ถ่ายภาพเพิ่มเติมเรียบร้อย · พร้อมดูสรุปผล"
                      : "สำหรับ QA ไม่บังคับถ่ายรูป สามารถข้ามไปดูสรุปผลได้ทันที"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic("tap");
                  setStage("topic-check");
                  window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
                }}
                className="h-12 rounded-control border border-carbon-600 bg-carbon-800 px-3.5 text-xs font-semibold text-ti-200 hover:border-ti-400 cursor-pointer shrink-0"
              >
                ← เช็คลิสต์
              </button>
              <button
                type="button"
                disabled={requireUnitPhotos && missingUnitSlots.length > 0}
                onClick={() => {
                  triggerHaptic("complete");
                  setIsSummaryOpen(true);
                }}
                className="inspection-topic-next app-primary-action flex min-h-12 flex-1 sm:flex-initial items-center justify-center gap-2 rounded-control bg-ember-500 px-4 py-3 text-sm font-bold hover:enabled:bg-ember-400 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>
                  {!requireUnitPhotos && unitPhotos.length === 0
                    ? "ข้ามและดูสรุปผล →"
                    : "ดูสรุปผลการตรวจ →"}
                </span>
              </button>
            </div>
          </div>
        </InspectionTopicDock>
      )}

      {currentItem && stage === "topic-check" && currentDefects.length > 0 && (
        <InspectionTopicDock key={currentItem.id} keepVisible={currentTopicAllChecked}>
          <div className="inspection-glass-surface inspection-topic-dock pointer-events-auto mx-auto grid w-full max-w-2xl gap-2.5 rounded-3xl border border-carbon-700/70 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-5 sm:p-4">
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold text-ti-100">หัวข้อที่ {currentItem.seq}</span>
                <span className="font-mono tabular-nums text-ti-300">
                  เช็กแล้ว {currentTopicCheckedCount} / {currentDefects.length} รายการ
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="ความคืบหน้าการตรวจหัวข้อนี้"
                aria-valuemin={0}
                aria-valuemax={currentDefects.length}
                aria-valuenow={currentTopicCheckedCount}
                className="h-1 overflow-hidden rounded-full bg-carbon-700/60"
              >
                <div
                  className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${canFinishCurrentDefectTopic ? "bg-pass" : "bg-ember-500"}`}
                  style={{ width: `${(currentTopicCheckedCount / currentDefects.length) * 100}%` }}
                />
              </div>
              <p
                id="inspection-topic-hint"
                aria-live="polite"
                aria-atomic="true"
                className={`text-[11px] leading-relaxed ${currentTopicAllChecked && currentTopicBlockReason ? "font-medium text-fail" : "text-ti-300"}`}
              >
                {!currentTopicAllChecked
                  ? `เหลืออีก ${currentDefects.length - currentTopicCheckedCount} รายการ · เลือกผลตรวจให้ครบเพื่อไปต่อ`
                  : currentTopicBlockReason ?? "ตรวจครบแล้ว · พร้อมยืนยันหัวข้อนี้"}
              </p>
            </div>
            <button
              type="button"
              disabled={!canFinishCurrentDefectTopic}
              aria-describedby="inspection-topic-hint"
              onClick={handleNext}
              className="inspection-topic-next app-primary-action flex min-h-12 w-full items-center justify-center gap-2 rounded-control bg-ember-500 px-4 py-3 text-sm font-bold hover:enabled:bg-ember-400 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500 sm:w-auto"
            >
              <span>{isLast
                ? (offerUnitPhotos ? "ถัดไป · ถ่ายรูปรอบตัวเครื่อง" : "ดูสรุปผลการตรวจ")
                : `ยืนยันและไปหัวข้อที่ ${items[activeIndex + 1]?.seq ?? currentItem.seq + 1}`}</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </InspectionTopicDock>
      )}

      {currentItem && stage === "topic-check" && currentDefects.length === 0 && (
        <RunnerActionDock
          key={currentItem.id}
          item={currentItem}
          answer={currentAnswer}
          isDone={isCurrentStepDone}
          allDone={allDone && items.every((item) => draft.confirmedItemIds.includes(item.id))}
          isLast={isLast}
          nextStepLabel={offerUnitPhotos ? "ถัดไป · ถ่ายรูปรอบตัวเครื่อง ▶" : undefined}
          onPass={handleSelectPass}
          onFail={handleSelectFail}
          onNA={handleSelectNA}
          onConfirm={handleNext}
          onSummary={() => {
            if (offerUnitPhotos) {
              triggerHaptic("tap");
              setStage("unit-photos");
              window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
            } else {
              triggerHaptic("complete");
              setIsSummaryOpen(true);
            }
          }}
        />
      )}

      {leaveDialog}

      {/* Screen S07 Summary & Decision Modal */}
      <InspectionSummaryModal
        isOpen={isSummaryOpen}
        evaluation={evaluation}
        items={items}
        answers={answers}
        unitPhotos={offerUnitPhotos ? unitPhotos : []}
        onEditUnitPhotos={
          offerUnitPhotos
            ? () => {
                setIsSummaryOpen(false);
                setStage("unit-photos");
              }
            : undefined
        }
        role={inspection.role}
        isSubmitting={isSubmitting}
        errorMessage={submitError}
        onClose={() => {
          setIsSummaryOpen(false);
        }}
        onSubmit={handleSubmitInspection}
      />
    </div>
  );
}
