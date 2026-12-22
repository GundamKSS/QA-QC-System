"use client";

import { overviewEvidenceRequired } from "@/lib/inspections/overview-rules";
import { EvidenceCapture } from "@/components/inspections/EvidenceCapture";

import Link from "next/link";
import {
  confirmedDraftIndex,
  emptyInspectionDraft,
  pickLatestInspectionDraft,
  resumeDraftIndex,
  type InspectionDraft,
  type StoredInspectionDraft,
} from "@/lib/inspections/draft";
import {
  clearInspectionDraft,
  loadInspectionDraft,
  pruneExpiredInspectionDrafts,
  saveInspectionDraft,
} from "@/lib/inspections/inspection-draft-storage";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  measureDisplayInteraction,
  useDisplayMode,
  useDisplayTransitionLock,
} from "@/lib/display-mode/store";
import {
  cancelClaimApi,
  fetchInspectionDraftApi,
  fetchInspectionTemplate,
  fetchInspectionTemplateStatusApi,
  saveInspectionDraftApi,
  submitInspectionApi,
  syncInspectionTemplateApi,
} from "@/lib/inspections/client";
import type { InspectionTemplateStatus } from "@/lib/inspections/template-sync";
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
import { InspectionIntroMedia } from "@/components/inspections/InspectionIntroMedia";
import { InspectionStepIsland } from "@/components/inspections/InspectionStepIsland";
import { InspectionTopicDock } from "@/components/inspections/InspectionTopicDock";
import { RunnerActionDock } from "@/components/inspections/RunnerActionDock";
import { UnitPhotosStep } from "@/components/inspections/UnitPhotosStep";
import {
  defectRowKey,
  TopicDefectChecklist,
  type DefectCheckChoice,
} from "@/components/inspections/TopicDefectChecklist";
import { TemplateUpdateBanner } from "@/components/inspections/TemplateUpdateBanner";
import { useHydrated } from "@/lib/hooks/useBrowserState";

type Props = {
  id: string;
  queueHref?: string;
  initialInspection: StoredInspection | null;
  initialTemplate?: InspectionTemplateData | null;
  initialServerDraft?: StoredInspectionDraft | null;
  inspectorName?: string;
  onPauseOffline?: () => void;
};

/**
 * Screen S06: Unified Mobile-First Inspection Runner & Checklist View.
 * Matches the single-card mobile layout with top `<` back / `ยกเลิกตรวจ` actions,
 * centered Serial & step progress, minimalist vector animation, and bottom sticky Pass/Fail buttons.
 */
export function InspectionRunnerView({
  id,
  initialInspection,
  queueHref = "/jobs",
  initialTemplate,
  initialServerDraft,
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
  const serverSyncSupported = Boolean(
    inspection && inspection.status === "IN_PROGRESS" && inspection.inspectorId !== "local",
  );

  const [localSavedState, setLocalSavedState] = useState<InspectionDraft>(() => emptyInspectionDraft());
  const [serverDraftState, setServerDraftState] = useState<StoredInspectionDraft | null>(
    initialServerDraft ?? null,
  );
  const [serverDraftLoaded, setServerDraftLoaded] = useState(false);
  const [serverDraftLoadError, setServerDraftLoadError] = useState<string | null>(null);
  const [draftLoadAttempt, setDraftLoadAttempt] = useState(0);
  const savedState = useMemo(
    () => pickLatestInspectionDraft(localSavedState, serverDraftState?.draft ?? null),
    [localSavedState, serverDraftState],
  );
  const savedDraft = savedState.answers;
  const [draftProgress, setDraftProgress] = useState<Pick<InspectionDraft, "currentItemId" | "confirmedItemIds" | "overviewVideo"> | null>(null);
  const [stage, setStage] = useState<"welcome" | "topic-intro" | "topic-check" | "unit-photos">("welcome");
  const [unitPhotos, setUnitPhotos] = useState<UnitWalkaroundPhoto[]>(
    () => initialServerDraft?.unitPhotos ?? [],
  );
  const [photoDraftState, setPhotoDraftState] = useState<UnitPhotoDraftState>(() =>
    initialServerDraft?.unitPhotos?.length
      ? {
          status: "saved",
          savedSlots: initialServerDraft.unitPhotos.map((p) => p.slot),
          errorMessage: null,
        }
      : INITIAL_UNIT_PHOTO_DRAFT_STATE,
  );
  const photoSaveSeqRef = useRef(0);
  const draftSaveSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const hasLocalEditsRef = useRef(false);
  const draftSyncTimerRef = useRef<number | null>(null);
  const dirtyServerDraftRef = useRef<InspectionDraft | null>(null);
  const latestUnitPhotosRef = useRef<UnitWalkaroundPhoto[]>(initialServerDraft?.unitPhotos ?? []);
  const stepPanelRef = useRef<HTMLDivElement>(null);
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
  const items = useMemo(() => template?.items.map((item) => ({
    ...item,
    defectBindings: template.itemDefects[item.id],
  })) ?? [], [template]);
  const activeIndex = currentIndex ?? resumeDraftIndex(items, draft);
  const maxConfirmedIndex = confirmedDraftIndex(items, draft);
  const maxUnlocked = template?.items.length
    ? Math.min(maxConfirmedIndex, maxUnlockedStepIndex(items, answers))
    : 0;
  const [blockMessage, setBlockMessage] = useState<string | null>(null);
  const [blockExiting, setBlockExiting] = useState(false);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitMissingItemIds, setSubmitMissingItemIds] = useState<number[]>([]);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [serverDraftSyncFailed, setServerDraftSyncFailed] = useState(false);
  const [templateUpdateStatus, setTemplateUpdateStatus] = useState<InspectionTemplateStatus | null>(null);
  const [isSyncingTemplate, setIsSyncingTemplate] = useState(false);
  const [templateSyncError, setTemplateSyncError] = useState<string | null>(null);
  const [templateSyncNotice, setTemplateSyncNotice] = useState<{
    message: string;
    reopenedStepSeqs?: number[];
  } | null>(null);
  const [templateCheckSeq, setTemplateCheckSeq] = useState(0);

  useDisplayTransitionLock(isSubmitting || cancelling || savingDraft || isSyncingTemplate, "inspection-submit");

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
      setServerDraftSyncFailed(false);
      setConfirmCancel(true);
    }

    window.addEventListener("qcheck:runner-cancel", onCancel);
    return () => {
      window.removeEventListener("qcheck:runner-cancel", onCancel);
    };
  }, []);

  // 2.4 Load local draft from IndexedDB on mount (migrates any legacy localStorage draft)
  useEffect(() => {
    let cancelled = false;
    void loadInspectionDraft(id).then((loaded) => {
      if (cancelled || hasLocalEditsRef.current) return;
      setLocalSavedState(loaded);
    });
    void pruneExpiredInspectionDrafts();
    return () => {
      cancelled = true;
    };
  }, [id]);

  // 2.5 Fetch latest server-side draft on mount (enables seamless phone <-> PC resume even across cached navigations)
  useEffect(() => {
    if (!serverSyncSupported) return;
    let cancelled = false;

    async function loadServerDraft() {
      try {
        const remote = await fetchInspectionDraftApi(id);
        if (cancelled) return;
        setServerDraftLoaded(true);
        setServerDraftLoadError(null);
        if (!remote || hasLocalEditsRef.current) return;
        setServerDraftState(remote);

        const localNow = await loadInspectionDraft(id);
        if (cancelled || hasLocalEditsRef.current) return;
        const winner = pickLatestInspectionDraft(localNow, remote.draft);
        if (winner === remote.draft) {
          setLocalSavedState(remote.draft);
          void saveInspectionDraft(id, remote.draft);
          if (remote.unitPhotos && remote.unitPhotos.length > 0) {
            latestUnitPhotosRef.current = remote.unitPhotos;
            setUnitPhotos(remote.unitPhotos);
            setPhotoDraftState({
              status: "saved",
              savedSlots: remote.unitPhotos.map((p) => p.slot),
              errorMessage: null,
            });
            void persistUnitPhotoDraft(id, remote.unitPhotos, []);
          }
        }
      } catch {
        if (!cancelled) setServerDraftLoadError("ยังโหลดฉบับร่างจากเซิร์ฟเวอร์ไม่ได้ กรุณาลองอีกครั้งเพื่อรับผลตรวจล่าสุด");
      }
    }

    void loadServerDraft();
    return () => {
      cancelled = true;
    };
  }, [id, serverSyncSupported, draftLoadAttempt]);

  // 2.6 Flush pending draft to server when app/tab goes to background (e.g. switching from phone to PC)
  useEffect(() => {
    if (!serverSyncSupported) return;

    function flushOnHide() {
      if (document.visibilityState !== "hidden") return;
      const pending = dirtyServerDraftRef.current;
      if (!pending) return;
      if (draftSyncTimerRef.current !== null) {
        window.clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
      dirtyServerDraftRef.current = null;
      void saveInspectionDraftApi(
        id,
        {
          draft: pending,
          unitPhotos: latestUnitPhotosRef.current,
          updatedAt: pending.updatedAt,
        },
        { keepalive: true },
      ).catch(() => {
        // Best-effort flush on tab hide
      });
    }

    document.addEventListener("visibilitychange", flushOnHide);
    return () => {
      document.removeEventListener("visibilitychange", flushOnHide);
      if (draftSyncTimerRef.current !== null) {
        window.clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
    };
  }, [id, serverSyncSupported]);

  // 3.5 Poll for Head QC template updates (new defect/version in same template vs switched template)
  const loadedTemplateVersionId = template?.template.versionId;
  useEffect(() => {
    if (!serverSyncSupported || !loadedTemplateVersionId) return;
    let cancelled = false;
    let inFlight = false;

    async function checkForUpdate() {
      if (cancelled || inFlight) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const status = await fetchInspectionTemplateStatusApi(id, loadedTemplateVersionId);
        if (cancelled || !status) return;
        if (status.kind === "up_to_date") {
          setTemplateUpdateStatus(null);
        } else {
          setTemplateUpdateStatus(status);
        }
      } catch {
        // Ignore transient offline/polling errors; next tick or focus will retry
      } finally {
        inFlight = false;
      }
    }

    void checkForUpdate();
    const interval = window.setInterval(() => {
      void checkForUpdate();
    }, 15_000);
    const onFocusOrOnline = () => {
      void checkForUpdate();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkForUpdate();
      }
    };

    window.addEventListener("focus", onFocusOrOnline);
    window.addEventListener("online", onFocusOrOnline);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocusOrOnline);
      window.removeEventListener("online", onFocusOrOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [id, serverSyncSupported, loadedTemplateVersionId, templateCheckSeq]);

  // Auto-dismiss post-sync confirmation notice after 8 seconds (when no reopened steps require clicking)
  useEffect(() => {
    if (!templateSyncNotice) return;
    if (templateSyncNotice.reopenedStepSeqs && templateSyncNotice.reopenedStepSeqs.length > 0) return;
    const timer = window.setTimeout(() => {
      setTemplateSyncNotice(null);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [templateSyncNotice]);

  // 3. Load saved unit walkaround photos draft from IndexedDB
  useEffect(() => {
    let cancelled = false;
    void loadUnitPhotoDraft(id).then((loaded) => {
      if (cancelled || loaded.length === 0) return;
      if (latestUnitPhotosRef.current.length === 0) {
        latestUnitPhotosRef.current = loaded;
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

  function scheduleServerDraftSync(
    stamped: InspectionDraft,
    photos: UnitWalkaroundPhoto[],
    options?: { immediate?: boolean },
  ) {
    if (!serverSyncSupported) return;
    dirtyServerDraftRef.current = stamped;
    if (draftSyncTimerRef.current !== null) {
      window.clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }

    const push = () => {
      draftSyncTimerRef.current = null;
      const payloadDraft = dirtyServerDraftRef.current ?? stamped;
      dirtyServerDraftRef.current = null;
      void saveInspectionDraftApi(id, {
        draft: payloadDraft,
        unitPhotos: photos,
        updatedAt: payloadDraft.updatedAt,
      }).then((res) => {
        if (res.status === "saved") {
          setServerDraftState((prev) => {
            if (prev && Date.parse(prev.updatedAt) > Date.parse(res.updatedAt)) {
              return prev;
            }
            return {
              draft: payloadDraft,
              unitPhotos: photos,
              updatedAt: res.updatedAt,
            };
          });
        }
      }).catch(() => {
        // Keep local draft safely; next edit or pause will retry
      });
    };

    if (options?.immediate) {
      push();
    } else {
      draftSyncTimerRef.current = window.setTimeout(push, 800);
    }
  }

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
    hasLocalEditsRef.current = true;
    latestUnitPhotosRef.current = next;
    setUnitPhotos(next);
    const stamped: InspectionDraft = { ...draft, updatedAt: new Date().toISOString() };
    scheduleServerDraftSync(stamped, next);
    return persistPhotos(next);
  }

  function handleRetryPhotoDraft(): Promise<boolean> {
    return persistPhotos(unitPhotos);
  }

  function saveDraft(next: InspectionDraft, options?: { syncNow?: boolean }) {
    const stamped: InspectionDraft = { ...next, updatedAt: new Date().toISOString() };
    hasLocalEditsRef.current = true;
    setLocalSavedState(stamped);
    setDraftProgress({ currentItemId: stamped.currentItemId, confirmedItemIds: stamped.confirmedItemIds, overviewVideo: stamped.overviewVideo });
    const seq = ++draftSaveSeqRef.current;
    void saveInspectionDraft(id, stamped).then((ok) => {
      if (ok || seq !== draftSaveSeqRef.current) return;
      const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
      if (serverSyncSupported && isOnline) {
        setBlockMessage("บันทึกฉบับร่างลงเครื่องไม่สำเร็จ ระบบจะซิงค์ขึ้นเซิร์ฟเวอร์แทน กรุณาอย่าเพิ่งปิดหน้านี้");
      } else {
        setBlockMessage("บันทึกฉบับร่างไม่สำเร็จ พื้นที่บนอุปกรณ์อาจเต็ม กรุณาอย่าเพิ่งปิดหน้านี้");
      }
    });
    scheduleServerDraftSync(stamped, latestUnitPhotosRef.current, { immediate: options?.syncNow });
    return true;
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
    if (draftSyncTimerRef.current !== null) {
      window.clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    dirtyServerDraftRef.current = null;
    latestUnitPhotosRef.current = [];
    setServerDraftState(null);
    setUserEdits({});
    setDefectChecksByItem({});
    setDraftProgress(emptyInspectionDraft());
    setCurrentIndex(0);
    setUnitPhotos([]);
    setPhotoDraftState(INITIAL_UNIT_PHOTO_DRAFT_STATE);
    setLocalSavedState(emptyInspectionDraft());
    void clearUnitPhotoDraft(id);
    void clearInspectionDraft(id);
  }

  async function handleMergeTemplateUpdate() {
    if (!template || isSyncingTemplate) return;
    setIsSyncingTemplate(true);
    setTemplateSyncError(null);

    if (draftSyncTimerRef.current !== null) {
      window.clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    dirtyServerDraftRef.current = null;

    try {
      const res = await syncInspectionTemplateApi(id, {
        mode: "merge",
        currentVersionId: template.template.versionId,
        draft,
        unitPhotos: latestUnitPhotosRef.current,
      });

      if (res.status === "synced" && res.mode === "merge") {
        const stampedUpdatedAt = res.draft.updatedAt ?? new Date().toISOString();
        const syncedDraft: InspectionDraft = { ...res.draft, updatedAt: stampedUpdatedAt };
        setLocalSavedState(syncedDraft);
        void saveInspectionDraft(id, syncedDraft);
        hasLocalEditsRef.current = false;
        setServerDraftState({
          draft: syncedDraft,
          unitPhotos: res.unitPhotos,
          updatedAt: stampedUpdatedAt,
        });
        setUserEdits({});
        setDefectChecksByItem({});
        setDraftProgress({
          currentItemId: syncedDraft.currentItemId,
          confirmedItemIds: syncedDraft.confirmedItemIds,
        });
        setTemplate(res.template);
        setCurrentIndex(res.nextCurrentIndex);
        setTemplateUpdateStatus(null);
        setTemplateSyncError(null);

        const parts: string[] = [];
        if (res.diff.addedDefectCount > 0) parts.push(`+${res.diff.addedDefectCount} จุดตรวจใหม่`);
        if (res.diff.addedItemCount > 0) parts.push(`+${res.diff.addedItemCount} หัวข้อใหม่`);
        const suffix = parts.length > 0 ? ` (${parts.join(", ")})` : "";
        const activeSeq = res.template.items[res.nextCurrentIndex]?.seq;
        const otherReopened = res.reopenedStepSeqs.filter((seq) => seq !== activeSeq);
        setTemplateSyncNotice({
          message: `อัปเดตเป็น ${res.template.template.name} (v${res.template.template.versionNo}) เรียบร้อย · ผลที่ตรวจไว้เดิมยังอยู่ครบ${suffix}`,
          reopenedStepSeqs: otherReopened,
        });
        triggerHaptic("tap");
      } else if (res.status === "error") {
        setTemplateSyncError(res.message);
        if (res.httpStatus === 409) {
          setTemplateCheckSeq((n) => n + 1);
        }
      }
    } catch {
      setTemplateSyncError("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่ออัปเดตแบบตรวจได้ กรุณาลองอีกครั้ง");
    } finally {
      setIsSyncingTemplate(false);
    }
  }

  async function handleResetTemplateUpdate() {
    if (!template || isSyncingTemplate) return;
    setIsSyncingTemplate(true);
    setTemplateSyncError(null);

    if (draftSyncTimerRef.current !== null) {
      window.clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    dirtyServerDraftRef.current = null;

    try {
      const res = await syncInspectionTemplateApi(id, {
        mode: "reset",
        currentVersionId: template.template.versionId,
      });

      if (res.status === "synced" && res.mode === "reset") {
        handleClearDraft();
        hasLocalEditsRef.current = false;
        setTemplate(res.template);
        setStage("welcome");
        setCurrentIndex(0);
        setIsSummaryOpen(false);
        setBlockMessage(null);
        setTemplateUpdateStatus(null);
        setTemplateSyncError(null);
        setTemplateSyncNotice({
          message: `เปลี่ยนเป็นเทมเพลต ${res.template.template.name} (v${res.template.template.versionNo}) เรียบร้อย พร้อมเริ่มตรวจใหม่`,
        });
        triggerHaptic("tap");
        window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
      } else if (res.status === "error") {
        setTemplateSyncError(res.message);
      }
    } catch {
      setTemplateSyncError("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อเปลี่ยนเทมเพลตได้ กรุณาลองอีกครั้ง");
    } finally {
      setIsSyncingTemplate(false);
    }
  }

  function exitToJobsList() {
    if (onPauseOffline) { onPauseOffline(); return; }
    router.push(inspection?.role === "QA" ? "/qa-queue" : queueHref);
  }

  async function handlePauseInspection() {
    setCancelError(null);
    setServerDraftSyncFailed(false);
    const stamped: InspectionDraft = { ...draft, updatedAt: new Date().toISOString() };
    hasLocalEditsRef.current = true;
    setDraftProgress({ currentItemId: stamped.currentItemId, confirmedItemIds: stamped.confirmedItemIds, overviewVideo: stamped.overviewVideo });

    setLocalSavedState(stamped);
    const savedLocally = await saveInspectionDraft(id, stamped);

    if (unitPhotos.length > 0 && photoDraftState.status !== "saved") {
      const savedPhotos = await persistPhotos(unitPhotos);
      if (!savedPhotos) {
        setCancelError(`${UNIT_PHOTO_DRAFT_SAVE_ERROR} กรุณาลองบันทึกอีกครั้งก่อนออกจากหน้านี้`);
        return;
      }
    }

    if (draftSyncTimerRef.current !== null) {
      window.clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    dirtyServerDraftRef.current = null;

    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (serverSyncSupported && !onPauseOffline && !isOffline) {
      setSavingDraft(true);
      try {
        const res = await saveInspectionDraftApi(id, {
          draft: stamped,
          unitPhotos,
          updatedAt: stamped.updatedAt,
        });
        if (res.status === "saved") {
          setServerDraftState({
            draft: stamped,
            unitPhotos,
            updatedAt: res.updatedAt,
          });
          exitToJobsList();
          return;
        }
        if (savedLocally) {
          setServerDraftSyncFailed(true);
          setCancelError("บันทึกร่างลงเครื่องนี้แล้ว แต่ยังซิงค์ขึ้นเซิร์ฟเวอร์ไม่ได้ (ยังเปิดต่อบนเครื่องอื่นไม่ได้)");
          return;
        }
        setCancelError(res.message || "บันทึกร่างไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
        return;
      } catch {
        if (savedLocally) {
          setServerDraftSyncFailed(true);
          setCancelError("บันทึกร่างลงเครื่องนี้แล้ว แต่ยังเชื่อมต่อเซิร์ฟเวอร์ไม่ได้ (ยังเปิดต่อบนเครื่องอื่นไม่ได้)");
          return;
        }
        setCancelError("บันทึกร่างไม่สำเร็จ กรุณาตรวจสอบพื้นที่บนเครื่องและการเชื่อมต่อ");
        return;
      } finally {
        setSavingDraft(false);
      }
    }

    if (!savedLocally) {
      setCancelError("บันทึกร่างไม่สำเร็จ กรุณาตรวจสอบพื้นที่บนเครื่อง");
      return;
    }

    exitToJobsList();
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
      router.push(inspection.role === "QA" ? "/qa-queue" : queueHref);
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
            disabled={cancelling || savingDraft}
            onClick={() => setConfirmCancel(false)}
            className="h-10 rounded-xl border border-ti-600 px-3.5 text-xs text-ti-200 hover:border-ti-400 disabled:opacity-50"
          >
            ตรวจต่อ
          </button>
          <button
            type="button"
            disabled={cancelling || savingDraft}
            onClick={() => void handlePauseInspection()}
            className="h-10 rounded-xl bg-ember-500 hover:bg-ember-400 px-4 text-xs font-semibold text-white shadow-sm disabled:opacity-60"
          >
            {savingDraft
              ? "กำลังบันทึกร่าง…"
              : serverDraftSyncFailed
                ? "ลองซิงค์ร่างอีกครั้ง"
                : "บันทึกร่าง & กลับหน้ารวมงาน"}
          </button>
        </div>
        {serverDraftSyncFailed && (
          <div className="text-center">
            <button
              type="button"
              disabled={cancelling || savingDraft}
              onClick={exitToJobsList}
              className="text-xs text-ti-300 hover:text-ti-100 underline underline-offset-2"
            >
              กลับหน้ารวมงานโดยเก็บเฉพาะเครื่องนี้
            </button>
          </div>
        )}
        <div className="pt-2 border-t border-carbon-700/60 text-center">
          <button
            type="button"
            onClick={handleReleaseClaim}
            disabled={cancelling || savingDraft}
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
            href={queueHref}
            className="inline-flex rounded-control border border-ti-600 bg-carbon-800 px-3 py-1.5 text-xs text-ti-200 hover:border-ti-400"
          >
            กลับหน้ารวมงาน
          </Link>
        </div>
      </div>
    );
  }

  if (serverSyncSupported && !serverDraftLoaded) {
    return (
      <div className="mx-auto max-w-xl space-y-3 p-6 text-center" role="status">
        <p>{serverDraftLoadError ?? "กำลังโหลดฉบับร่างและหัวข้อที่ตรวจค้างไว้…"}</p>
        {serverDraftLoadError && (
          <>
            <button type="button" className="rounded-control border px-4 py-2" onClick={() => {
              setServerDraftLoadError(null);
              setDraftLoadAttempt((value) => value + 1);
            }}>ลองโหลดฉบับร่างอีกครั้ง</button>
            {Object.keys(savedState.answers).length > 0 && (
              <button type="button" className="block w-full text-sm underline" onClick={() => setServerDraftLoaded(true)}>
                ใช้ฉบับร่างบนเครื่องนี้ก่อน (อาจยังไม่ใช่ข้อมูลล่าสุด)
              </button>
            )}
          </>
        )}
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

  const total = items.length;
  const currentItem = items[activeIndex] ?? items[0];
  const introItem = stage === "topic-intro" ? currentItem : undefined;
  const currentAnswer = currentItem ? answers[currentItem.id] : undefined;
  const isLast = activeIndex === total - 1;
  const isCurrentStepDone = currentItem ? isItemDone(currentItem, currentAnswer) : false;

  const answeredCount = items.filter((item) => draft.confirmedItemIds.includes(item.id) && isItemDone(item, answers[item.id])).length;
  const percent = total > 0 ? Math.round((answeredCount / total) * 100) : 0;
  const allDone = areAllItemsDone(items, answers);

  const evaluation = evalUnitResult(items, answers, { role: inspection.role });
  const overviewPhotoRule = template.overviewRules?.photoRule;
  const flexibleOverviewPhotos = overviewPhotoRule === "ALWAYS";
  const requireUnitPhotos = requiresUnitPhotos(evaluation.result, inspection.role, overviewPhotoRule);
  const showWalkaround = requireUnitPhotos || shouldOfferUnitPhotos(evaluation.result);
  const requireOverviewVideo = overviewEvidenceRequired(template.overviewRules?.videoRule, evaluation.result);
  const missingOverviewVideo = requireOverviewVideo && !draft.overviewVideo;
  const offerUnitPhotos = showWalkaround || requireOverviewVideo;
  const missingUnitSlots = missingUnitPhotoSlots(evaluation.result, unitPhotos, inspection.role, overviewPhotoRule);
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
    }, { syncNow: true })) return;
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
    if (!currentItem || currentAnswer?.status === "NORMAL") return;
    measureDisplayInteraction();
    const nextAnswer: ItemAnswer = {
      status: "NORMAL",
      value: currentAnswer?.value ?? null,
      defects: [],
      photos: currentAnswer?.photos?.filter((photo) => photo.scope === "TOPIC") ?? [],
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
    setSubmitMissingItemIds([]);

    try {
      const validItemIds = new Set(items.map((item) => item.id));
      const scopedAnswers: Record<number, ItemAnswer> = {};
      for (const [rawId, ans] of Object.entries(answers)) {
        const numericId = Number(rawId);
        if (validItemIds.has(numericId)) {
          scopedAnswers[numericId] = ans;
        }
      }
      const res = await submitInspectionApi(inspection.id, {
        planId: inspection.planId,
        workOrderId: inspection.workOrderId ?? "",
        role: inspection.role,
        answers: scopedAnswers,
        decision,
        unitPhotos: showWalkaround ? unitPhotos : [],
        overviewVideo: draft.overviewVideo,
      });

      if (res.status === "done") {
        finishOfflineInspection(inspection.id, "COMPLETED");
        handleClearDraft();
        setIsSummaryOpen(false);
        router.push(inspection.role === "QA" ? "/qa-queue" : queueHref);
      } else {
        setSubmitError(res.message || "ไม่สามารถบันทึกผลการตรวจได้");
        setSubmitMissingItemIds(Array.isArray(res.missingItemIds) ? res.missingItemIds : []);
        if (res.message?.includes("หัวข้อในร่างไม่ตรงกับแบบตรวจ")) {
          setTemplateCheckSeq((n) => n + 1);
        }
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
        const key = defectRowKey(d, idx);
        derived[key] = currentAnswer.naDefectKeys?.includes(key) ? "NA" : "PASS";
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
        const key = defectRowKey(d, idx);
        derived[key] = isNg ? "NG" : currentAnswer.naDefectKeys?.includes(key) ? "NA" : "PASS";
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
  const needsPhoto = currentTopicAllChecked && currentTopicBlockReason?.includes("ถ่ายรูป");

  function goToIncompleteCheck() {
    measureDisplayInteraction();
    const panel = stepPanelRef.current;
    const target = panel?.querySelector<HTMLElement>("[data-inspection-incomplete='true']") ?? panel;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start", behavior: noMotion ? "instant" : "smooth" });
  }

  const templateUpdateBanner = (
    <TemplateUpdateBanner
      updateStatus={templateUpdateStatus}
      syncNotice={templateSyncNotice}
      syncError={templateSyncError}
      isSyncing={isSyncingTemplate}
      answeredCount={answeredCount}
      serialPump={inspection.serialPump}
      onMergeUpdate={() => void handleMergeTemplateUpdate()}
      onConfirmReset={() => void handleResetTemplateUpdate()}
      onDismissNotice={() => setTemplateSyncNotice(null)}
      onJumpToSeq={(seq) => {
        const idx = items.findIndex((it) => it.seq === seq);
        if (idx >= 0) {
          setCurrentIndex(idx);
          setStage("topic-check");
          setTemplateSyncNotice(null);
          window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
        }
      }}
    />
  );

  if (stage === "welcome") {
    return (
      <div style={{ animation: "none" }} className="min-w-0 w-full max-w-xl lg:max-w-none mx-auto flex flex-col min-h-[calc(100dvh-8.5rem)] p-3 sm:p-5 gap-4">
        <div className="rounded-3xl border border-carbon-700 bg-carbon-800 p-5 sm:p-7 space-y-5 shadow-sm">
          {leaveDialog}
          {templateUpdateBanner}
          {/* Welcome Header */}
          <div className="space-y-2 text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-ember-500/40 bg-ember-500/10 px-3 py-1 text-xs font-semibold text-ember-400">
              <span>เริ่มการตรวจคุณภาพ</span>
              <span className="font-mono">· {template.template.role}</span>
            </div>
            <h1 className="wrap-anywhere text-2xl sm:text-3xl font-bold font-mono text-ti-50 tracking-tight">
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
    <div style={{ animation: "none" }} className="min-w-0 w-full max-w-2xl lg:max-w-none mx-auto flex flex-col min-h-[calc(100dvh-8.5rem)] overflow-x-clip p-2 sm:p-5 pb-[calc(13rem+env(safe-area-inset-bottom))] sm:pb-[calc(13rem+env(safe-area-inset-bottom))] gap-3">
      <InspectionStepIsland
        items={items}
        answers={answers}
        currentIndex={activeIndex}
        maxUnlockedIndex={maxUnlocked}
        onSelectStep={handleSelectStep}
        onBlockedJump={(reason) => setBlockMessage(reason)}
        onIncompleteClick={stage === "topic-check" && currentTopicCheckedCount > 0 && !canFinishCurrentDefectTopic
          ? goToIncompleteCheck
          : undefined}
      />
      {/* Main Unified Inspection Card */}
      <div className="min-w-0 w-full rounded-3xl border border-carbon-700 bg-carbon-800 p-3 sm:p-6 space-y-3 shadow-sm">
        {/* 1. Unified Work Order, Progress Counter & Serial Header */}
        <div
          id={introItem ? "inspection-topic-overview" : undefined}
          className={introItem
            ? "top-[calc(max(.5rem,env(safe-area-inset-top))+3.5rem)] z-30 -mx-3 space-y-2 rounded-b-2xl bg-carbon-800 px-3 pb-2 sm:-mx-6 sm:px-6 [@media(min-height:34rem)]:sticky"
            : "space-y-1.5"}
        >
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
          <h1 className={`wrap-anywhere font-bold font-mono text-ti-50 tracking-tight ${introItem ? "text-xl sm:text-2xl" : "text-center text-2xl sm:text-3xl"}`}>
            Serial {inspection.serialPump}
          </h1>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-carbon-900">
            <div
              className="h-full rounded-full bg-gradient-to-r from-ember-500 to-pass transition-all duration-300"
              style={{ width: `${Math.max(4, percent)}%` }}
            />
          </div>
          {introItem && (
            <div className="pt-1">
              <span className="text-xs font-semibold text-ember-500">หัวข้อที่ {introItem.seq} / {total}</span>
              <h2 id="inspection-topic-title" className="wrap-anywhere text-base font-bold leading-snug text-ti-50 sm:text-lg">
                {introItem.title}
              </h2>
            </div>
          )}
          {introItem?.referenceImage && (
            <InspectionIntroMedia
              key={introItem.id}
              item={introItem}
              status={currentAnswer?.status}
              totalSteps={total}
              referenceImage={introItem.referenceImage}
              noMotion={noMotion}
            />
          )}
        </div>

        {/* Live Template / Defect Update Banner */}
        {templateUpdateBanner}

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
        {introItem && (
          <div
            key={`intro-${introItem.id}`}
            id="inspection-topic-intro"
            role="region"
            aria-labelledby="inspection-topic-title"
            className={`space-y-4 pt-1 motion-reduce:animate-none ${noMotion ? "" : slideDir === "next" ? "animate-slide-next" : "animate-slide-prev"}`}
          >
            {!introItem.referenceImage && (
              <StepMinimalAnimation item={introItem} status={currentAnswer?.status} totalSteps={total} />
            )}
            {introItem.helpText && (
              <p className="wrap-anywhere px-1 text-sm leading-relaxed text-ti-300">{introItem.helpText}</p>
            )}

            {currentDefects.length > 0 && (
              <section aria-labelledby="inspection-topic-points" className="rounded-2xl border border-carbon-700/80 bg-carbon-900/50 px-3.5 pt-3.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-carbon-700/80 pb-2.5">
                  <h3 id="inspection-topic-points" className="text-sm font-semibold text-ti-100">จุดที่ต้องตรวจในหัวข้อนี้</h3>
                  <span className="shrink-0 font-mono text-xs text-ti-400">{currentDefects.length} รายการ</span>
                </div>
                <ul className="list-disc divide-y divide-carbon-700/60 pl-5">
                  {currentDefects.map((d, idx) => (
                    <li
                      key={`${d.itemDefectId ?? d.defectId}-${idx}`}
                      className="py-2.5 text-sm wrap-anywhere text-ti-100 marker:text-ember-500"
                    >
                      {d.nameTh}
                    </li>
                  ))}
                </ul>
              </section>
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
              เริ่มตรวจหัวข้อที่ {introItem.seq}
            </button>
          </div>
        )}

        {currentItem && stage === "topic-check" && (
          <div
            key={`check-${currentItem.id}`}
            id="inspection-step-panel"
            ref={stepPanelRef}
            tabIndex={-1}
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
        {stage === "unit-photos" && showWalkaround && (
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
            requiredPhotoCount={flexibleOverviewPhotos ? 1 : 4}
            maxPhotos={flexibleOverviewPhotos ? 5 : 7}
          />
        )}
        {stage === "unit-photos" && (requireOverviewVideo || draft.overviewVideo) && (
          <EvidenceCapture photos={[]} hidePhotoCapture requiresVideo={requireOverviewVideo}
            video={draft.overviewVideo}
            missingNotes={missingOverviewVideo ? ["ถ่ายวิดีโอภาพรวมก่อนดูสรุปผล"] : []}
            onPhotosChange={() => {}}
            onVideoChange={(overviewVideo) => saveDraft({ ...draft, overviewVideo })}
          />
        )}
      </div>

      {stage === "unit-photos" && (
        <InspectionTopicDock keepVisible>
          <div className="inspection-glass-surface inspection-topic-dock pointer-events-auto mx-auto grid w-full max-w-2xl gap-2.5 rounded-3xl border border-carbon-700/70 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-5 sm:p-4">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-ti-100">ขั้นตอนสุดท้าย · หลักฐานภาพรวม</span>
                <span className="font-mono tabular-nums text-ti-300">
                  {unitPhotos.length} รูป
                </span>
              </div>
              <p
                aria-live="polite"
                className={`text-[11px] leading-relaxed ${
                  missingUnitPhotosMsg || missingOverviewVideo ? "font-medium text-amber-300" : "text-pass"
                }`}
              >
                {missingUnitPhotosMsg || missingOverviewVideo
                  ? (missingUnitPhotosMsg ?? "กรุณาถ่ายวิดีโอภาพรวม")
                  : draft.overviewVideo && !showWalkaround
                    ? "บันทึกวิดีโอภาพรวมแล้ว · พร้อมดูสรุปผล"
                    : requireUnitPhotos
                    ? "ถ่ายครบ 4 ด้านหลักแล้ว · พร้อมดูสรุปและบันทึกผล"
                    : unitPhotos.length > 0
                      ? "ถ่ายภาพเพิ่มเติมเรียบร้อย · พร้อมดูสรุปผล"
                      : "สามารถข้ามการถ่ายรูปและไปดูสรุปผลได้"}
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
                disabled={missingUnitSlots.length > 0 || missingOverviewVideo}
                onClick={() => {
                  triggerHaptic("complete");
                  setIsSummaryOpen(true);
                }}
                className="inspection-topic-next app-primary-action flex min-h-12 flex-1 sm:flex-initial items-center justify-center gap-2 rounded-control bg-ember-500 px-4 py-3 text-sm font-bold hover:enabled:bg-ember-400 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>
                  {!requireUnitPhotos && !requireOverviewVideo && unitPhotos.length === 0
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
              aria-describedby="inspection-topic-hint"
              onClick={canFinishCurrentDefectTopic ? handleNext : goToIncompleteCheck}
              className={`flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-control px-4 py-3 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500 sm:w-auto ${
                canFinishCurrentDefectTopic
                  ? "app-primary-action bg-ember-500 hover:bg-ember-400"
                  : "border border-ember-500/60 bg-ember-500/10 text-ember-500 hover:bg-ember-500/20"
              }`}
            >
              <span>{!canFinishCurrentDefectTopic ? (needsPhoto ? "ไปถ่ายรูปหลักฐาน" : "ไปข้อที่ยังไม่ครบ") : isLast
                ? (offerUnitPhotos ? "ถัดไป · หลักฐานท้ายการตรวจ" : "ดูสรุปผลการตรวจ")
                : `ยืนยันและไปหัวข้อที่ ${items[activeIndex + 1]?.seq ?? currentItem.seq + 1}`}</span>
              <span aria-hidden="true">{canFinishCurrentDefectTopic ? "→" : "↕"}</span>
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
          nextStepLabel={offerUnitPhotos ? "ถัดไป · หลักฐานท้ายการตรวจ ▶" : undefined}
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
        unitPhotos={showWalkaround ? unitPhotos : []}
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
        missingItemIds={submitMissingItemIds}
        onJumpToItem={(itemId) => {
          const targetIdx = items.findIndex((it) => it.id === itemId);
          setIsSummaryOpen(false);
          setSubmitError(null);
          setSubmitMissingItemIds([]);
          if (targetIdx >= 0) {
            setCurrentIndex(targetIdx);
            setStage("topic-check");
            window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
          }
        }}
        onClose={() => {
          setIsSummaryOpen(false);
          setSubmitMissingItemIds([]);
        }}
        onSubmit={handleSubmitInspection}
      />
    </div>
  );
}
