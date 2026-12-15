"use client";

import { MasterFormDialog } from "@/components/master/MasterFormDialog";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { LoadError } from "@/components/feedback/LoadError";
import { StepAnimationPreview } from "@/components/inspections/StepMinimalAnimation";
import { ChecklistAnimationGallery } from "@/components/master/ChecklistAnimationGallery";
import { ChecklistReferencePhotoEditor } from "@/components/master/ChecklistReferencePhotoEditor";
import { AppBack } from "@/components/ui/AppBack";
import { SearchSelect } from "@/components/ui/SearchSelect";
import { useApiRead } from "@/lib/api/client";
import { invalidateApiReads } from "@/lib/api/invalidate";
import { ANIMATION_TYPE_LABELS, getStepMeasurementConfig, inferItemAnimationType } from "@/lib/inspections/rules";
import {
  type InputType,
  type PhotoRule,
  type TemplateRole,
  type VideoRule,
} from "@/lib/inspections/types";
import {
  TEMPLATE_ROLE_LABELS,
  type ChecklistItemDefectInput,
  type ChecklistTemplateSummary,
  type MasterDefectCatalogItem,
  type ModelChecklistHistoryPayload,
  type ModelChecklistItemInput,
  type ModelChecklistPayload,
} from "@/lib/master/model-checklist-types";
import {
  EditMasterDefectModal,
  ModalPortal,
  TopicDefectPickerModal,
  TopicInspectGuideModal,
} from "./TemplateDefectModals";
import { useModelChecklists } from "./useModelChecklists";

type EditableChecklistItem = ModelChecklistItemInput & { editorId: number };

type Props = {
  canEdit: boolean;
  initialTemplateId?: number;
  dialogReturnHref?: string;
  creating?: boolean;
  onCreated?: (id: number) => void;
  initialModelId?: number;
  initialRole?: TemplateRole;
  onBack?: () => void;
};

const INPUT_TYPE_OPTIONS: { value: InputType; label: string }[] = [
  { value: "PASS_FAIL", label: "ปกติ / พบปัญหา" },
  { value: "NUMBER", label: "กรอกตัวเลข" },
  { value: "TEXT", label: "กรอกข้อความ" },
];

const PHOTO_RULE_OPTIONS: { value: PhotoRule; label: string }[] = [
  { value: "ON_FAIL", label: "บังคับเมื่อพบปัญหา" },
  { value: "ALWAYS", label: "บังคับทุกครั้ง" },
  { value: "NONE", label: "ไม่บังคับ" },
];

const DEFECT_PHOTO_RULE_OPTIONS: { value: PhotoRule; label: string }[] = [
  { value: "NONE", label: "ไม่บังคับ" },
  { value: "ALWAYS", label: "ทุกครั้ง (Pass และ NG)" },
  { value: "ON_FAIL", label: "เฉพาะ NG" },
];

const VIDEO_RULE_OPTIONS: { value: VideoRule; label: string }[] = [
  { value: "NONE", label: "ไม่บังคับ" },
  { value: "ON_FAIL", label: "บังคับเมื่อพบปัญหา" },
  { value: "ALWAYS", label: "บังคับทุกครั้ง" },
];

const FINAL_PHOTO_RULE_HELP: Record<PhotoRule | "default", string> = {
  default: "เมื่อผลตรวจรวมผ่านหรือผ่านแบบมีเงื่อนไข QC ต้องถ่าย 4 ด้าน ส่วน QA ถ่ายหรือข้ามได้ หากผลรวมไม่ผ่าน จะข้ามการถ่ายรูปรอบเครื่อง",
  NONE: "ยืนยันผลได้โดยไม่มีรูปรอบตัวเครื่อง",
  ON_FAIL: "ต้องถ่ายรูปรอบตัวเครื่อง 4 ด้าน เมื่อผลตรวจรวมไม่ผ่าน",
  ALWAYS: "ต้องถ่ายรูปรอบตัวเครื่อง 4 ด้านทุกผลตรวจ ทั้ง QC และ QA",
};

const FINAL_VIDEO_RULE_HELP: Record<VideoRule, string> = {
  NONE: "ยืนยันผลได้โดยไม่มีวิดีโอภาพรวม",
  ON_FAIL: "ต้องถ่ายวิดีโอภาพรวม 1 คลิป เมื่อผลตรวจรวมไม่ผ่าน",
  ALWAYS: "ต้องถ่ายวิดีโอภาพรวม 1 คลิปทุกผลตรวจ ทั้ง QC และ QA",
};

export function ModelChecklistConfiguratorView({
  canEdit,
  initialTemplateId,
  initialModelId,
  dialogReturnHref,
  initialRole = "QC",
  creating = false,
  onCreated,
  onBack,
}: Props) {
  const { data, loading, error, reload } = useModelChecklists(
    initialTemplateId,
    initialRole,
    initialModelId,
  );

  const [isSaving, setIsSaving] = useState(false);
  const [published, setPublished] = useState<{ editorVersion: number; versionNo: number } | null>(null);
  const serverVersion = data?.activeVersionNo ?? 0;
  // Keep the editor mounted when the API refreshes after one of its own publishes.
  const ownPublish = published && serverVersion >= published.editorVersion && serverVersion <= published.versionNo
    ? published
    : null;
  const editorVersion = ownPublish?.editorVersion ?? serverVersion;
  const content = (
    <div className={`mx-auto w-full min-w-0 max-w-6xl space-y-5 p-4 ${dialogReturnHref ? "sm:p-6" : "sm:p-6 lg:p-8"}`}>
      {!dialogReturnHref && <div className="flex flex-wrap items-center justify-between gap-3">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="app-back-btn master-back"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m12 5-7 7 7 7M5 12h14" />
            </svg>
            <span>กลับไปเทมเพลตเช็คลิสต์</span>
          </button>
        ) : (
          <AppBack href="/master/checklist-templates">
            กลับไปเทมเพลตเช็คลิสต์
          </AppBack>
        )}
        <Link
          href="/master/models"
          className="inline-flex h-9 items-center gap-1.5 rounded-control border border-carbon-600 bg-carbon-800 px-3.5 text-xs font-semibold text-ti-100 hover:border-ember-500/60 hover:text-ember-300 transition-colors"
        >
          <span>ไปหน้ารุ่นปั๊ม (Master Model) เพื่อเลือก Template</span>
          <span>→</span>
        </Link>
      </div>}

      {error && <LoadError message={error} onRetry={reload} />}

      {!data ? (
        !error && <CardsSkeleton label="กำลังโหลดข้อมูลการจัดลำดับเช็คลิสต์ของ Template" />
      ) : initialTemplateId && data.selectedTemplateId !== initialTemplateId ? (
        <p role="alert">ไม่พบเทมเพลตที่เลือก</p>
      ) : (
        <TemplateChecklistEditor
          key={`tpl-${data.selectedTemplateId}-${editorVersion}`}
          isSaving={isSaving}
          setIsSaving={setIsSaving}
          creating={creating}
          data={data}
          canEdit={canEdit}
          loading={loading}
          activeVersionNo={ownPublish?.versionNo ?? serverVersion}
          onPublished={(id, versionNo) => {
            if (creating) {
              onCreated?.(id);
            } else {
              setPublished({ editorVersion, versionNo });
            }
          }}
          onVersionSwitched={() => {
            setPublished(null);
            reload();
          }}
          onSaved={() => {
            reload();
          }}
        />
      )}
    </div>
  );
  if (!dialogReturnHref) return content;
  return (
    <MasterFormDialog wide title={creating ? "เพิ่มเทมเพลตเช็คลิสต์" : "แก้ไขเทมเพลตเช็คลิสต์"}
      cancelHref={dialogReturnHref} pending={isSaving} ready={Boolean(data)} failed={Boolean(error)}>
      <div className="master-checklist-scroll">{content}</div>
    </MasterFormDialog>
  );
}

function TemplateChecklistEditor({
  isSaving, setIsSaving,
  creating,
  activeVersionNo,
  onPublished,
  onVersionSwitched,
  data,
  canEdit,
  loading,
  onSaved,
}: {
  isSaving: boolean;
  setIsSaving: (saving: boolean) => void;
  creating: boolean;
  activeVersionNo: number;
  onPublished: (id: number, versionNo: number) => void;
  onVersionSwitched: () => void;
  data: ModelChecklistPayload;
  canEdit: boolean;
  loading: boolean;
  onSaved: (savedTemplateId?: number) => void;
}) {
  const currentTemplate: ChecklistTemplateSummary | undefined =
    creating ? undefined : data.templates.find((t) => t.templateId === data.selectedTemplateId);

  const [activeMainTab, setActiveMainTab] = useState<"steps" | "history">("steps");

  const [templateCode, setTemplateCode] = useState<string>(
    () => currentTemplate?.templateCode ?? "",
  );
  const [templateName, setTemplateName] = useState<string>(
    () => currentTemplate?.templateName ?? "",
  );
  const [scope, setScope] = useState<string>(
    () => currentTemplate?.scope ?? "",
  );
  const initialRole: TemplateRole = currentTemplate?.role ?? data.role;
  const [hasQcRole, setHasQcRole] = useState<boolean>(
    () => initialRole === "QC" || initialRole === "BOTH",
  );
  const [hasQaRole, setHasQaRole] = useState<boolean>(
    () => initialRole === "QA" || initialRole === "BOTH",
  );
  const templateRole: TemplateRole =
    hasQcRole && hasQaRole ? "BOTH" : hasQaRole ? "QA" : "QC";

  const [catalog, setCatalog] = useState<MasterDefectCatalogItem[]>(
    () => data.defectCatalog ?? [],
  );
  const catalogById = useMemo(
    () => new Map(catalog.map((d) => [d.defectId, d])),
    [catalog],
  );

  const nextEditorId = useRef(data.items.length + 1);
  const [items, setItems] = useState<EditableChecklistItem[]>(() => {
    if (creating) return [];
    const sourceItems: ModelChecklistItemInput[] =
      data.items.length > 0
        ? data.items.map((it): ModelChecklistItemInput => ({
            topicCode: it.topicCode ?? `CHK-${String(it.seq).padStart(2, "0")}`,
            title: it.title,
            inputType: it.inputType,
            isRequired: it.isRequired,
            photoRule:
              it.photoRule === "ALWAYS" || it.photoRule === "NONE"
                ? it.photoRule
                : "ON_FAIL",
            videoRule: it.videoRule,
            animationType: inferItemAnimationType(it),
            helpText: it.helpText ?? null,
            referenceImage: it.referenceImage ?? null,
            referenceCaption: it.referenceCaption ?? null,
            defects: (data.itemDefects?.[it.id] ?? []).map((d) => ({
              defectId: d.defectId,
              part: d.part ?? null,
              photoRule: d.photoRule ?? "ON_FAIL",
              videoRule: d.videoRule,
            })),
          }))
        : [];
    return sourceItems.map((it, i) => ({
      ...it,
      editorId: i + 1,
      topicCode: it.topicCode ?? `CHK-${String(i + 1).padStart(2, "0")}`,
      defects: it.defects ?? [],
    }));
  });

  const [quickModelId, setQuickModelId] = useState<string>("");
  const [assignSide, setAssignSide] = useState<TemplateRole>(initialRole);
  const [isAssigningModel, setIsAssigningModel] = useState(false);

  const [overviewRules, setOverviewRules] = useState(data.overviewRules ?? {});
  const [showOverview, setShowOverview] = useState(false);
  const [selectedEditorId, setSelectedEditorId] = useState<number | null>(1);
  const selectedStep = items.find((item) => item.editorId === selectedEditorId) ?? items[0];
  const [animationEditorId, setAnimationEditorId] = useState<number | null>(null);
  const [pendingImages, setPendingImages] = useState(0);
  const animationStepIndex = items.findIndex((item) => item.editorId === animationEditorId);
  const [defectPickerStepIdx, setDefectPickerStepIdx] = useState<number | null>(null);
  const [inspectGuideStepIdx, setInspectGuideStepIdx] = useState<number | null>(null);
  const [editingMasterDefect, setEditingMasterDefect] = useState<MasterDefectCatalogItem | null>(
    null,
  );

  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [saveBanner, setSaveBanner] = useState<{
    tone: "pass" | "fail";
    message: string;
  } | null>(null);

  function toggleRoleSide(side: "QC" | "QA", checked: boolean) {
    const nextQc = side === "QC" ? checked : hasQcRole;
    const nextQa = side === "QA" ? checked : hasQaRole;
    if (!nextQc && !nextQa) {
      setSaveBanner({
        tone: "fail",
        message: "ต้องเลือกฝั่งตรวจอย่างน้อย 1 ฝั่ง (QC หรือ QA)",
      });
      return;
    }
    setHasQcRole(nextQc);
    setHasQaRole(nextQa);
    const nextRole: TemplateRole = nextQc && nextQa ? "BOTH" : nextQa ? "QA" : "QC";
    setAssignSide(nextRole);
    setSaveBanner(null);
  }

  function handleUpdateItemDefects(index: number, nextDefects: ChecklistItemDefectInput[]) {
    handleUpdateItem(index, { defects: nextDefects });
  }

  function handleRemoveItemDefect(index: number, bindingIndex: number) {
    const cur = items[index]?.defects ?? [];
    handleUpdateItem(index, {
      defects: cur.filter((_, i) => i !== bindingIndex),
    });
  }

  function resolveDefectsForItem(item: ModelChecklistItemInput) {
    const out = [];
    for (const [bindingIndex, ref] of (item.defects ?? []).entries()) {
      const found = catalogById.get(ref.defectId);
      if (found) out.push({ ...found, bindingIndex, binding: ref });
    }
    return out;
  }

  function handleUpdateItem(index: number, patch: Partial<ModelChecklistItemInput>) {
    setItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
    setSaveBanner(null);
  }

  function updateStepMedia(editorId: number, patch: Partial<ModelChecklistItemInput>) {
    setItems((previous) => previous.map((item) => item.editorId === editorId ? { ...item, ...patch } : item));
    setSaveBanner(null);
  }

  function handleMoveItem(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
    setSaveBanner(null);
  }

  function handleRemoveItem(index: number) {
    if (items.length <= 1) {
      setSaveBanner({
        tone: "fail",
        message: "ต้องมีหัวข้อเช็คลิสต์อย่างน้อย 1 ขั้นตอนใน Template นี้",
      });
      return;
    }
    setItems((prev) => prev.filter((_, idx) => idx !== index));
    setSelectedEditorId((items[index + 1] ?? items[index - 1]).editorId);
    setSaveBanner(null);
  }

  function handleAddFromMasterPool(poolItem: ModelChecklistItemInput) {
    const editorId = nextEditorId.current++;
    setItems((prev) => [
      ...prev,
      {
        ...poolItem,
        editorId,
        topicCode: `CHK-${String(prev.length + 1).padStart(2, "0")}`,
        defects: [],
      },
    ]);
    setSelectedEditorId(editorId);
    setSaveBanner(null);
  }

  function handleAddCustomBlankItem() {
    const editorId = nextEditorId.current++;
    setItems((prev) => [
      ...prev,
      {
        editorId,
        topicCode: `CHK-${String(prev.length + 1).padStart(2, "0")}`,
        title: "",
        inputType: "PASS_FAIL",
        isRequired: true,
        photoRule: "ON_FAIL",
        videoRule: "NONE",
        animationType: "GENERAL_CHECK",
        helpText: "",
        defects: [],
      },
    ]);
    setSelectedEditorId(editorId);
    setSaveBanner(null);
  }

  async function handlePublishVersion() {
    if (pendingImages) return;
    setIsSaving(true);
    setSaveBanner(null);

    try {
      const res = await fetch("/api/master/model-checklists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isNewTemplate: creating,
          templateId: currentTemplate?.templateId,
          templateCode: templateCode.trim(),
          templateName: templateName.trim(),
          scope: scope.trim() || null,
          role: templateRole,
          overviewRules,
          items,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        templateId?: number;
        versionNo?: number;
      };

      if (res.ok && json.status === "done" && json.templateId && json.versionNo) {
        setSaveBanner({
          tone: "pass",
          message:
            json.message ??
            "บันทึกและเผยแพร่เทมเพลตเช็คลิสต์เรียบร้อยแล้ว",
        });
        onPublished(json.templateId, json.versionNo);
        invalidateApiReads();
      } else {
        setSaveBanner({
          tone: "fail",
          message: json.message ?? "ไม่สามารถบันทึกเทมเพลตเช็คลิสต์ได้ กรุณาตรวจสอบข้อมูล",
        });
      }
    } catch {
      setSaveBanner({
        tone: "fail",
        message: "เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์",
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleAssignModelToTemplate(
    targetModelId: number,
    assignTplId: number | null,
    targetRole: TemplateRole = assignSide,
  ) {
    setIsAssigningModel(true);
    setSaveBanner(null);
    try {
      const res = await fetch("/api/master/model-checklists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "assign_model_template",
          modelId: targetModelId,
          role: targetRole,
          templateId: assignTplId,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
      };
      if (res.ok && json.status === "done") {
        setSaveBanner({
          tone: "pass",
          message: json.message ?? "อัปเดตการผูก Template กับรุ่นปั๊มเรียบร้อยแล้ว",
        });
        setQuickModelId("");
        invalidateApiReads();
        onSaved(currentTemplate?.templateId);
      } else {
        setSaveBanner({
          tone: "fail",
          message: json.message ?? "ไม่สามารถผูก Template กับรุ่นปั๊มได้",
        });
      }
    } catch {
      setSaveBanner({
        tone: "fail",
        message: "เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์",
      });
    } finally {
      setIsAssigningModel(false);
    }
  }

  const unlinkedModels = useMemo(() => {
    if (!currentTemplate) return data.models;
    const tplId = currentTemplate.templateId;
    return data.models.filter((m) => {
      if (assignSide === "BOTH") {
        return m.qcTemplateId !== tplId || m.qaTemplateId !== tplId;
      }
      if (assignSide === "QA") {
        return m.qaTemplateId !== tplId;
      }
      return m.qcTemplateId !== tplId;
    });
  }, [data.models, currentTemplate, assignSide]);

  return (
    <div className="space-y-5" aria-busy={loading || isSaving || isAssigningModel}>
      {/* Active Template Header & 2 Tab Icon Buttons */}
      <div className="space-y-3 rounded-panel border border-carbon-700 bg-carbon-800 p-3 sm:p-4">
        <div className="grid items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="space-y-1.5 min-w-0">
            <h1 className="text-lg font-bold leading-tight text-ti-50 sm:text-xl">
              {currentTemplate?.templateName || templateName || "สร้างเทมเพลตเช็คลิสต์"}
            </h1>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-ember-500/20 border border-ember-500/40 px-2.5 py-0.5 font-mono text-xs sm:text-sm font-bold text-ember-300">
                {currentTemplate?.templateCode ?? templateCode}
              </span>
              <span className="rounded bg-carbon-700 px-2 py-0.5 text-xs font-semibold text-ti-200">
                {TEMPLATE_ROLE_LABELS[templateRole]}
              </span>
              {!creating && <span className="rounded bg-carbon-700 px-2 py-0.5 font-mono text-xs text-ti-200">
                เวอร์ชันปัจจุบัน v{activeVersionNo}
              </span>}
              {currentTemplate?.updatedAt && (
                <span className="text-xs text-ti-400 flex items-center gap-1">
                  <span>· ปรับปรุงล่าสุด:</span>
                  <span className="font-mono text-ti-200">
                    {new Date(currentTemplate.updatedAt).toLocaleString("th-TH", {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    น.
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* 2 Tab Icon Buttons (Steps Ordering vs Version History) */}
          {!creating && <div
            role="tablist"
            aria-label="สลับมุมมองการจัดลำดับเช็คลิสต์และประวัติเวอร์ชัน"
            className="inline-flex w-fit items-center gap-1.5 rounded-control border border-carbon-600 bg-carbon-900 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMainTab === "steps"}
              onClick={() => setActiveMainTab("steps")}
              title="จัดลำดับเช็คลิสต์ (เพิ่ม / ลบ / แก้ไข / เรียงลำดับ)"
              className={`inline-flex h-9 items-center gap-2 rounded px-3 text-xs font-semibold transition-all ${
                activeMainTab === "steps"
                  ? "bg-ember-500 text-carbon-900 shadow-sm"
                  : "text-ti-300 hover:bg-carbon-800 hover:text-ti-100"
              }`}
            >
              <svg
                className="w-4 h-4 shrink-0"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
                />
              </svg>
              <span>จัดลำดับเช็คลิสต์</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeMainTab === "history"}
              onClick={() => setActiveMainTab("history")}
              title="ดูประวัติเวอร์ชันและบันทึกการแก้ไข (Version History & Audit)"
              className={`inline-flex h-9 items-center gap-2 rounded px-3 text-xs font-semibold transition-all ${
                activeMainTab === "history"
                  ? "bg-ember-500 text-carbon-900 shadow-sm"
                  : "text-ti-300 hover:bg-carbon-800 hover:text-ti-100"
              }`}
            >
              <svg
                className="w-4 h-4 shrink-0"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <span>ประวัติเวอร์ชัน</span>
            </button>
          </div>}
        </div>

        {/* Editable Template Metadata & Publish Button when on Steps tab */}
        {activeMainTab === "steps" && (
          <details open={creating} className="rounded-control border border-carbon-700 bg-carbon-900/40">
            <summary className="cursor-pointer px-3 py-2.5 text-xs font-semibold text-ti-200">ตั้งค่าเทมเพลตและรุ่นที่ใช้งาน</summary>
            <div className="space-y-3 border-t border-carbon-700 p-3">
              <div className="grid items-end gap-3 sm:grid-cols-12">
                <div className="sm:col-span-3 space-y-1">
                  <label className="block text-[11px] text-ti-400">
                    รหัส Template (Code)
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    maxLength={64}
                    value={templateCode}
                    onChange={(e) => setTemplateCode(e.target.value)}
                    className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 font-mono text-xs sm:text-sm text-ti-50 disabled:opacity-60"
                  />
                </div>

                <div className="sm:col-span-4 space-y-1">
                  <label className="block text-[11px] text-ti-400">
                    ชื่อ Template เช็คลิสต์ *
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="เช่น Template 1 — ปั๊มลมลูกสูบมาตรฐาน"
                    className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-xs sm:text-sm text-ti-50 focus:outline-none focus:ring-1 focus:ring-ember-500 disabled:opacity-60"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-[11px] text-ti-400">
                    ขอบเขต (Scope)
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                    placeholder="เช่น Piston, Oil-Free"
                    className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-xs sm:text-sm text-ti-50 focus:outline-none focus:ring-1 focus:ring-ember-500 disabled:opacity-60"
                  />
                </div>

                <fieldset className="sm:col-span-2 space-y-1">
                  <legend className="block text-[11px] text-ti-400">ฝั่งตรวจ *</legend>
                  <div className="flex h-10 items-center gap-1.5 rounded-control border border-carbon-600 bg-carbon-900 px-1.5">
                    <label
                      className={`flex h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded text-xs font-semibold transition-colors ${
                        hasQcRole
                          ? "bg-ember-500/20 text-ember-300 border border-ember-500/50"
                          : "text-ti-400 hover:text-ti-200"
                      } ${!canEdit ? "opacity-60 cursor-not-allowed" : ""}`}
                    >
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={hasQcRole}
                        onChange={(e) => toggleRoleSide("QC", e.target.checked)}
                        className="size-3.5 accent-ember-500"
                      />
                      <span>QC</span>
                    </label>
                    <label
                      className={`flex h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded text-xs font-semibold transition-colors ${
                        hasQaRole
                          ? "bg-ember-500/20 text-ember-300 border border-ember-500/50"
                          : "text-ti-400 hover:text-ti-200"
                      } ${!canEdit ? "opacity-60 cursor-not-allowed" : ""}`}
                    >
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={hasQaRole}
                        onChange={(e) => toggleRoleSide("QA", e.target.checked)}
                        className="size-3.5 accent-ember-500"
                      />
                      <span>QA</span>
                    </label>
                  </div>
                </fieldset>

              </div>

              {/* Linked Master Models Section */}
              {currentTemplate && (
                <div className="rounded-control border border-carbon-700 bg-carbon-900/60 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ti-100">
                      รุ่นปั๊ม (Master Model) ที่ใช้ Template นี้อยู่ ({currentTemplate.linkedModels.length} รุ่น)
                    </span>
                    <Link
                      href="/master/models"
                      className="text-[11px] font-semibold text-ember-400 hover:text-ember-300 underline"
                    >
                      จัดการที่หน้ารุ่นปั๊ม (Master Model) →
                    </Link>
                  </div>

                  {currentTemplate.linkedModels.length === 0 ? (
                    <p className="text-xs text-ti-400">
                      ยังไม่มีรุ่นปั๊มที่เลือกใช้ Template นี้ — สามารถผูกจาก Dropdown ด้านล่าง หรือไปเลือกที่เมนู{" "}
                      <Link href="/master/models" className="text-ember-400 underline">
                        รุ่นปั๊ม (Model)
                      </Link>
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {currentTemplate.linkedModels.map((m) => {
                        const sideLabel =
                          m.roles && m.roles.length === 2
                            ? "QC + QA"
                            : m.roles?.[0] ?? (currentTemplate.role === "BOTH" ? "QC + QA" : currentTemplate.role);
                        const unassignRole: TemplateRole =
                          m.roles && m.roles.length === 2
                            ? "BOTH"
                            : m.roles?.[0] ?? currentTemplate.role;
                        return (
                          <span
                            key={m.modelId}
                            className="inline-flex items-center gap-1.5 rounded bg-carbon-800 border border-carbon-600 px-2.5 py-1 text-xs text-ti-100"
                          >
                            <strong className="font-mono text-ember-300">{m.modelCode}</strong>
                            <span className="text-ti-400 text-[11px]">({m.brandName})</span>
                            <span className="rounded bg-carbon-700 px-1.5 py-0.2 font-mono text-[10px] text-ti-200">
                              {sideLabel}
                            </span>
                            {canEdit && (
                              <button
                                type="button"
                                disabled={isAssigningModel}
                                onClick={() => handleAssignModelToTemplate(m.modelId, null, unassignRole)}
                                className="ml-0.5 text-ti-400 hover:text-fail"
                                title={`ยกเลิกการผูก ${m.modelCode} (${sideLabel}) กับ Template นี้`}
                              >
                                ✕
                              </button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {canEdit && unlinkedModels.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {currentTemplate.role === "BOTH" && (
                        <select
                          value={assignSide}
                          onChange={(e) => setAssignSide(e.target.value as TemplateRole)}
                          aria-label="เลือกฝั่งที่ต้องการผูกรุ่นปั๊ม"
                          className="h-9 rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-xs text-ti-100"
                        >
                          <option value="BOTH">ผูกทั้ง 2 ฝั่ง (QC + QA)</option>
                          <option value="QC">ผูกเฉพาะฝั่ง QC</option>
                          <option value="QA">ผูกเฉพาะฝั่ง QA</option>
                        </select>
                      )}
                      <div className="min-w-0 flex-1 basis-56 max-w-md">
                        <SearchSelect
                          value={quickModelId}
                          onChange={(v) => setQuickModelId(v)}
                          className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-xs text-ti-100"
                          options={[
                            { value: "", label: "— เลือกรุ่นปั๊ม (Master Model) เพื่อผูกเข้ากับ Template นี้ —" },
                            ...unlinkedModels.map((m) => ({
                              value: String(m.modelId),
                              label: `${m.modelCode} — ${m.modelDescription ?? m.brandName}`,
                            })),
                          ]}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={!quickModelId || isAssigningModel}
                        onClick={() =>
                          handleAssignModelToTemplate(
                            Number(quickModelId),
                            currentTemplate.templateId,
                            currentTemplate.role === "BOTH" ? assignSide : currentTemplate.role,
                          )
                        }
                        className="h-9 rounded-control border border-ember-500/60 bg-ember-500/20 hover:bg-ember-500 hover:text-carbon-900 px-3.5 text-xs font-semibold text-ember-300 transition-colors disabled:opacity-40"
                      >
                        + ผูกรุ่นนี้เข้ากับ Template
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </details>
        )}
      </div>

      {/* TAB 1: CHECKLIST ORDERING & EDITING */}
      {activeMainTab === "steps" && (
        <div className="space-y-4" role="tabpanel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ti-100">ขั้นตอนตรวจ ({items.length})</h2>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsTemplateModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-control border border-carbon-600 bg-carbon-700/80 hover:bg-carbon-700 hover:border-ember-500/50 px-3 py-1.5 text-xs font-semibold text-ti-100 transition-colors shadow-sm"
                  title="เปิดหน้าต่างเลือกข้อตรวจมาตรฐานกลาง"
                >
                  <svg className="w-3.5 h-3.5 text-ember-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                  <span>ดึงจากคลังข้อตรวจมาตรฐาน ({data.masterPool.length})</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddCustomBlankItem}
                  className="inline-flex items-center gap-1.5 rounded-control border border-ember-500/60 bg-ember-500/20 hover:bg-ember-500 hover:text-carbon-900 px-3 py-1.5 text-xs font-semibold text-ember-300 transition-colors"
                >
                  <span>+ เพิ่มข้อตรวจใหม่</span>
                </button>
              </div>
            )}
          </div>

          {selectedStep ? (
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,16.5rem)_minmax(0,1fr)]">
              <div className="lg:hidden">
                <label className="block text-xs font-semibold text-ti-300">
                  เลือกขั้นตอน
                  <select value={showOverview ? "overview" : selectedStep.editorId} onChange={(event) => {
                    setShowOverview(event.target.value === "overview");
                    if (event.target.value !== "overview") setSelectedEditorId(Number(event.target.value));
                  }}
                    className="mt-1 min-h-11 w-full rounded-control border border-carbon-600 bg-carbon-800 px-3 text-sm text-ti-100">
                    {items.map((step, index) => <option key={step.editorId} value={step.editorId}>{index + 1}. {step.title.replace(/^\s*\d+\.\s*/, "").trim() || "ขั้นตอนใหม่"}</option>)}
                    <option value="overview">หลักฐานท้ายการตรวจ</option>
                  </select>
                </label>
              </div>
              <nav aria-label="รายการขั้นตอนตรวจ" className="hidden rounded-panel border border-carbon-700 bg-carbon-900/50 p-1.5 lg:sticky lg:top-2 lg:block">
                <ol className="max-h-[55dvh] space-y-1 overflow-y-auto overscroll-contain">
                  {items.map((step, index) => (
                    <li key={step.editorId}>
                      <button type="button" aria-current={!showOverview && step.editorId === selectedStep.editorId ? "step" : undefined}
                        onClick={() => { setSelectedEditorId(step.editorId); setShowOverview(false); }}
                        className="grid min-h-11 w-full grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-2 rounded-control border border-transparent px-2 py-2 text-left text-xs leading-5 text-ti-200 hover:bg-carbon-800 aria-[current=step]:border-ember-500/40 aria-[current=step]:bg-ember-500/10 aria-[current=step]:font-semibold aria-[current=step]:text-ti-50">
                        <span className="text-center font-mono tabular-nums text-ti-400">{String(index + 1).padStart(2, "0")}</span>
                        <span className="break-words">{step.title.replace(/^\s*\d+\.\s*/, "").trim() || "ขั้นตอนใหม่"}</span>
                      </button>
                    </li>
                  ))}
                  <li className="border-t border-carbon-700 pt-1">
                    <button
                      type="button"
                      aria-current={showOverview ? "step" : undefined}
                      onClick={() => setShowOverview(true)}
                      className="min-h-11 w-full rounded-control border border-transparent px-2 py-2 text-left text-xs text-ti-200 hover:bg-carbon-800 aria-[current=step]:border-ember-500/40 aria-[current=step]:bg-ember-500/10 aria-[current=step]:font-semibold"
                    >
                      หลักฐานท้ายการตรวจ
                    </button>
                  </li>
                </ol>
              </nav>
              {showOverview && (
                <section className="space-y-4 rounded-panel border border-carbon-700 bg-carbon-800 p-4">
                  <h3 className="text-sm font-bold text-ti-100">หลักฐานท้ายการตรวจ</h3>
                  <p className="text-xs text-ti-300">กติกานี้ใช้กับขั้นถ่ายรูปรอบตัวเครื่องก่อนสรุปผลตรวจ</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label htmlFor="final-overview-photo-rule" className="text-xs text-ti-300">รูปรอบตัวเครื่อง</label>
                      <SearchSelect id="final-overview-photo-rule" disabled={!canEdit}
                        aria-describedby="final-overview-photo-help"
                        value={overviewRules.photoRule ?? "default"}
                        options={[{ value: "default", label: "ใช้กติกา QC และ QA ตามปกติ" }, ...PHOTO_RULE_OPTIONS]}
                        className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2 text-xs text-ti-100"
                        onChange={(value) => setOverviewRules((rules) => ({
                          ...rules, photoRule: value === "default" ? undefined : value as PhotoRule,
                        }))}
                      />
                      <p id="final-overview-photo-help" aria-live="polite" className="min-h-8 text-xs leading-relaxed text-ti-300">
                        {FINAL_PHOTO_RULE_HELP[overviewRules.photoRule ?? "default"]}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="final-overview-video-rule" className="text-xs text-ti-300">วิดีโอภาพรวม</label>
                      <SearchSelect id="final-overview-video-rule" disabled={!canEdit}
                        aria-describedby="final-overview-video-help"
                        value={overviewRules.videoRule ?? "NONE"} options={VIDEO_RULE_OPTIONS}
                        className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2 text-xs text-ti-100"
                        onChange={(value) => setOverviewRules((rules) => ({ ...rules, videoRule: value as VideoRule }))}
                      />
                      <p id="final-overview-video-help" aria-live="polite" className="min-h-8 text-xs leading-relaxed text-ti-300">
                        {FINAL_VIDEO_RULE_HELP[overviewRules.videoRule ?? "NONE"]}
                      </p>
                    </div>
                  </div>
                </section>
              )}
              {!showOverview && items.map((item, idx) => {
                if (item.editorId !== selectedStep.editorId) return null;
                const boundDefects = resolveDefectsForItem(item);
                const overviewPhotoRuleId = `overview-photo-rule-${item.editorId}`;
                const overviewPhotoRuleField = (
                  <div className="min-w-0 space-y-1">
                    <label htmlFor={overviewPhotoRuleId} className="block text-[11px] text-ti-400">
                      กติกาถ่ายรูปภาพรวม
                    </label>
                    <SearchSelect
                      id={overviewPhotoRuleId}
                      disabled={!canEdit}
                      value={item.photoRule}
                      onChange={(value) => handleUpdateItem(idx, { photoRule: value as PhotoRule })}
                      className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-xs text-ti-100"
                      options={PHOTO_RULE_OPTIONS}
                    />
                  </div>
                );
                const topicVideoRuleId = `topic-video-rule-${item.editorId}`;
                const topicVideoRuleField = (
                  <div className="min-w-0 space-y-1">
                    <label htmlFor={topicVideoRuleId} className="block text-[11px] text-ti-400">
                      กติกาถ่ายวิดีโอของหัวข้อ
                    </label>
                    <SearchSelect
                      id={topicVideoRuleId}
                      disabled={!canEdit}
                      value={item.videoRule}
                      onChange={(value) => handleUpdateItem(idx, { videoRule: value as VideoRule })}
                      className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-xs text-ti-100"
                      options={VIDEO_RULE_OPTIONS}
                    />
                  </div>
                );
                const autoMeasurement = getStepMeasurementConfig({
                  id: idx + 1,
                  seq: idx + 1,
                  topicCode: item.topicCode,
                  title: item.title,
                  inputType: item.inputType,
                  isRequired: item.isRequired,
                  photoRule: item.photoRule,
                  videoRule: item.videoRule,
                  animationType: item.animationType,
                  helpText: item.helpText,
                });
                const defectsByCategory = new Map<string, typeof boundDefects>();
                for (const defect of boundDefects) {
                  const category = defect.category?.trim() || "ไม่ระบุหมวดหมู่";
                  const group = defectsByCategory.get(category);
                  if (group) group.push(defect);
                  else defectsByCategory.set(category, [defect]);
                }
                return (
                  <div
                    key={item.editorId}
                    className="rounded-panel border border-carbon-700 bg-carbon-800 p-4 space-y-3 transition-colors hover:border-carbon-600"
                  >
                    {/* Step Row Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-7 min-w-8 items-center justify-center rounded bg-ember-500/20 border border-ember-500/40 px-2 font-mono text-xs font-bold text-ember-300">
                          ขั้นตอนที่ {idx + 1}
                        </span>
                        <span className="min-w-0 break-words text-sm font-medium text-ti-100">
                          {item.title.trim() || "ยังไม่ได้ระบุชื่อหัวข้อตรวจ"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectGuideStepIdx(idx)}
                          className="rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-500/20"
                          title="ดูรายการตรวจของหัวข้อนี้"
                        >
                          ตรวจอะไรบ้าง ({boundDefects.length})
                        </button>

                        {canEdit && (
                          <>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveItem(idx, -1)}
                              className="size-7 rounded border border-carbon-600 bg-carbon-900 text-xs text-ti-300 hover:text-ti-50 disabled:opacity-30"
                              title="เลื่อนลำดับขึ้น"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              disabled={idx === items.length - 1}
                              onClick={() => handleMoveItem(idx, 1)}
                              className="size-7 rounded border border-carbon-600 bg-carbon-900 text-xs text-ti-300 hover:text-ti-50 disabled:opacity-30"
                              title="เลื่อนลำดับลง"
                            >
                              ▼
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              className="size-7 rounded border border-fail/40 bg-fail/10 text-xs text-fail hover:bg-fail hover:text-white"
                              title="ลบขั้นตอนนี้"
                            >
                              ✕
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(15rem,17rem)]">
                      <div className="grid content-start gap-3">
                        <div className="sm:col-span-full space-y-1">
                          <label className="block text-[11px] text-ti-400">
                            ชื่อหัวข้อตรวจ *
                          </label>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={item.title}
                            onChange={(e) => handleUpdateItem(idx, { title: e.target.value })}
                            placeholder="เช่น ตรวจสอบสภาพภายนอก ถังลม และสีเคลือบผิว"
                            className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-xs sm:text-sm text-ti-50 focus:outline-none focus:ring-1 focus:ring-ember-500 disabled:opacity-60"
                          />
                        </div>

                        <div className="min-w-0 space-y-1">
                          <label className="block text-[11px] text-ti-400">รูปแบบการตอบผล</label>
                          <SearchSelect
                            disabled={!canEdit}
                            value={item.inputType}
                            onChange={(v) => handleUpdateItem(idx, { inputType: v as InputType })}
                            className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-xs text-ti-100"
                            options={INPUT_TYPE_OPTIONS}
                          />
                        </div>

                        <div className="sm:col-span-full space-y-2">
                          {/* Measurement / Required Value Guidance & Toggle */}
                          {item.inputType === "NUMBER" || item.inputType === "TEXT" ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs">
                              <div className="space-y-0.5 min-w-0">
                                <p className="font-semibold text-cyan-700 dark:text-cyan-300">
                                  {item.inputType === "NUMBER"
                                    ? "หัวข้อนี้แสดงช่องกรอกค่าตัวเลข (ใช้บันทึกค่าทุกเครื่อง)"
                                    : "หัวข้อนี้แสดงช่องกรอกข้อความ / หมายเหตุ"}
                                </p>
                                <p className="text-[11px] text-ti-300">
                                  ระบุชื่อค่าหรือหน่วยที่ต้องการในช่องคำแนะนำด้านล่าง (เช่น &quot;ค่าแรงดันตัด (bar)&quot; หรือ &quot;กระแสมอเตอร์ (A)&quot;)
                                </p>
                              </div>
                              <label className={`inline-flex items-center gap-2 rounded-lg border border-carbon-600 bg-carbon-800 px-2.5 py-1.5 text-xs font-medium text-ti-100 shrink-0 ${canEdit ? "cursor-pointer" : "opacity-60"}`}>
                                <input
                                  type="checkbox"
                                  disabled={!canEdit}
                                  checked={item.isRequired}
                                  onChange={(e) => handleUpdateItem(idx, { isRequired: e.target.checked })}
                                  className="size-3.5 accent-ember-500"
                                />
                                <span>บังคับกรอกค่าก่อนไปข้อถัดไป</span>
                              </label>
                            </div>
                          ) : autoMeasurement ? (
                            <div className="flex flex-wrap items-center gap-2 rounded-control border border-pass/40 bg-pass/10 px-3 py-2 text-[11px] text-ti-200">
                              <span className="font-semibold text-pass">ช่องกรอกค่ามาตรฐานอัตโนมัติ:</span>
                              <span>
                                {autoMeasurement.fields.map((f) => `${f.label} (${f.unit})`).join(" · ")}
                              </span>
                              <span className="text-ti-400">(ไม่บังคับกรอก)</span>
                            </div>
                          ) : null}

                          <label className="block text-[11px] text-ti-400">
                            คำแนะนำวิธีตรวจ
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={item.helpText ?? ""}
                              onChange={(e) =>
                                handleUpdateItem(idx, { helpText: e.target.value })
                              }
                              placeholder={
                                item.inputType === "NUMBER"
                                  ? "ระบุชื่อค่าและหน่วยที่ต้องการให้ผู้ตรวจกรอก (เช่น ค่าแรงดันตัด bar หรือ กระแสมอเตอร์ A)"
                                  : "คำแนะนำวิธีตรวจสำหรับขั้นตอนนี้ (เช่น ตรวจดูรอยถลอก รอยเชื่อม หรือระดับน้ำมันกึ่งกลางตาแมว)"
                              }
                              className="h-9 w-full rounded-control border border-carbon-700 bg-carbon-900/60 px-3 text-xs text-ti-200 placeholder:text-ti-500"
                            />
                          </label>
                        </div>
                        {/* Bound Defects for this Topic (เจาะจง Defect เฉพาะหัวข้อนี้) */}
                        <div className="space-y-2 rounded-control border border-carbon-700 bg-carbon-900/40 p-3 sm:col-span-full">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-ti-200">
                              Defect ประจำหัวข้อนี้ ({boundDefects.length} รายการ)
                            </span>
                            <div className="flex items-center gap-2">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => setDefectPickerStepIdx(idx)}
                                  className="rounded border border-ember-500/50 bg-ember-500/15 px-2.5 py-1 text-[11px] font-semibold text-ember-300 hover:bg-ember-500 hover:text-carbon-900 transition-colors"
                                >
                                  + Defect
                                </button>
                              )}
                            </div>
                          </div>

                          {boundDefects.length > 0 && (
                            <div className="space-y-3">
                              {Array.from(defectsByCategory, ([category, defects]) => (
                                <div key={category} className="space-y-1.5">
                                  <h3 className="text-xs font-medium text-ti-400">{category}</h3>
                                  <ul aria-label={category} className="space-y-2">
                                    {defects.map((defect, bIdx) => (
                                      <li
                                        key={`${defect.defectId}-${bIdx}`}
                                        className="flex flex-wrap items-center gap-1 rounded-xl border border-carbon-600 bg-carbon-800 p-2"
                                      >
                                        <span id={`defect-label-${item.editorId}-${defect.bindingIndex}`} className="min-w-28 flex-1 wrap-anywhere px-1 py-1 text-xs font-semibold text-ti-100">
                                          {defect.nameTh}{defect.binding.part && ` · ${defect.binding.part}`}
                                        </span>
                                        <div className="grid w-full gap-2 sm:grid-cols-2 xl:w-80">
                                          <label className="min-w-0 space-y-1">
                                            <span id={`photo-label-${item.editorId}-${defect.bindingIndex}`} className="block text-[11px] text-ti-400">
                                              รูปถ่าย
                                            </span>
                                            <SearchSelect
                                              id={`photo-rule-${item.editorId}-${defect.bindingIndex}`}
                                              aria-labelledby={`defect-label-${item.editorId}-${defect.bindingIndex} photo-label-${item.editorId}-${defect.bindingIndex} photo-rule-${item.editorId}-${defect.bindingIndex}`}
                                              disabled={!canEdit}
                                              className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-xs text-ti-100"
                                              value={defect.binding.photoRule ?? "ON_FAIL"}
                                              options={DEFECT_PHOTO_RULE_OPTIONS}
                                              onChange={(value) => handleUpdateItemDefects(idx, (item.defects ?? []).map((row, i) =>
                                                i === defect.bindingIndex ? { ...row, photoRule: value as PhotoRule } : row,
                                              ))}
                                            />
                                          </label>
                                          <label className="min-w-0 space-y-1">
                                            <span id={`video-label-${item.editorId}-${defect.bindingIndex}`} className="block text-[11px] text-ti-400">
                                              วิดีโอ
                                            </span>
                                            <SearchSelect
                                              id={`video-rule-${item.editorId}-${defect.bindingIndex}`}
                                              aria-labelledby={`defect-label-${item.editorId}-${defect.bindingIndex} video-label-${item.editorId}-${defect.bindingIndex} video-rule-${item.editorId}-${defect.bindingIndex}`}
                                              disabled={!canEdit}
                                              className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-xs text-ti-100"
                                              value={defect.binding.videoRule ?? (defect.requiresVideo ? "ON_FAIL" : "NONE")}
                                              options={VIDEO_RULE_OPTIONS}
                                              onChange={(value) => handleUpdateItemDefects(idx, (item.defects ?? []).map((row, i) =>
                                                i === defect.bindingIndex ? { ...row, videoRule: value as VideoRule } : row,
                                              ))}
                                            />
                                          </label>
                                        </div>
                                        {canEdit && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => setEditingMasterDefect(defect)}
                                              className="grid size-8 shrink-0 place-items-center rounded-md text-ember-300 hover:bg-ember-500/15"
                                              title="แก้ไขค่าของ Defect นี้ (จะอัปเดตไปที่ Master Defect ด้วย)"
                                              aria-label={`แก้ไขค่า ${defect.nameTh}`}
                                            >
                                              <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                                                <path d="m14 5 5 5M4 20l4.5-1 12-12a1.4 1.4 0 0 0 0-2l-3.5-3.5-13 13z" />
                                              </svg>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleRemoveItemDefect(idx, defect.bindingIndex)}
                                              className="grid size-8 shrink-0 place-items-center rounded-md text-sm text-fail hover:bg-fail/15"
                                              aria-label={`นำ ${defect.nameTh} ออกจากหัวข้อนี้`}
                                            >
                                              <span aria-hidden="true">×</span>
                                            </button>
                                          </>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <section className="space-y-2 rounded-control border border-carbon-700 bg-carbon-900/40 p-3">
                          <h3 className="text-xs font-semibold text-ti-200">กติกาภาพรวมของหัวข้อนี้</h3>
                          <p className="text-xs text-ti-400">เมื่อบังคับถ่าย ให้ถ่ายภาพรวม 1–5 รูปต่อหัวข้อ</p>
                          <div className="grid gap-3 sm:grid-cols-2">
                            {overviewPhotoRuleField}
                            {topicVideoRuleField}
                          </div>
                        </section>
                      </div>
                      <aside aria-label="สื่อประกอบขั้นตอน" className="min-w-0 space-y-3 rounded-control border border-carbon-700 bg-carbon-900/35 p-3">
                        <div className="space-y-2">
                          <p className="text-[11px] text-ti-400">แอนิเมชันประจำขั้นตอน</p>
                          {canEdit ? (
                            <button type="button" aria-haspopup="dialog" onClick={() => setAnimationEditorId(item.editorId)}
                              className="flex min-h-10 w-full items-center justify-between gap-2 rounded-control border border-carbon-600 bg-carbon-900 px-2.5 py-1.5 text-left text-xs text-ti-100 hover:border-ember-500">
                              <span>{ANIMATION_TYPE_LABELS[item.animationType]}</span>
                              <span className="shrink-0 font-semibold text-ember-400">เลือกแบบ</span>
                            </button>
                          ) : <p className="text-sm text-ti-100">{ANIMATION_TYPE_LABELS[item.animationType]}</p>}
                          <StepAnimationPreview type={item.animationType} compact />
                        </div>

                        <div>
                          <ChecklistReferencePhotoEditor
                            image={item.referenceImage}
                            caption={item.referenceCaption}
                            editable={canEdit}
                            onImage={(referenceImage) => updateStepMedia(item.editorId, {
                              referenceImage,
                              ...(!referenceImage ? { referenceCaption: null } : {}),
                            })}
                            onCaption={(referenceCaption) => updateStepMedia(item.editorId, { referenceCaption })}
                            onPending={(delta) => setPendingImages((count) => count + delta)}
                          />
                        </div>

                      </aside>
                    </div>

                  </div>
                );
              })}
            </div>
          ) : <p className="rounded-panel border border-dashed border-carbon-600 p-6 text-center text-sm text-ti-300">เพิ่มข้อตรวจเพื่อเริ่มสร้างเช็คลิสต์</p>}

        </div>
      )}

      {activeMainTab === "steps" && (canEdit || saveBanner) && (
        <div className="sticky bottom-0 z-10 space-y-2 border-t border-carbon-700 bg-carbon-800 px-3 py-3">
          {saveBanner && (
            <div
              role="alert"
              className={`rounded-control border p-3.5 text-xs font-medium ${
                saveBanner.tone === "pass"
                  ? "border-pass/60 bg-pass/10 text-pass"
                  : "border-fail/60 bg-fail/10 text-fail"
              }`}
            >
              {saveBanner.message}
            </div>
          )}
          {canEdit && <div className="flex justify-end">
            <button
              type="button"
              disabled={isSaving || pendingImages > 0 || !templateName.trim() || !templateCode.trim() || !items.length}
              onClick={handlePublishVersion}
              className="min-h-10 w-full sm:w-auto rounded-control app-primary-action bg-ember-500 hover:bg-ember-400 px-4 text-xs font-semibold text-carbon-900 shadow-sm disabled:opacity-50"
            >
              {isSaving
                ? "กำลังบันทึก..."
                : "บันทึกและเผยแพร่"}
            </button>
          </div>}
        </div>
      )}

      {/* TAB 2: INLINE VERSION HISTORY & AUDIT LOGS */}
      {activeMainTab === "history" && currentTemplate && (
        <InlineTemplateHistoryPanel
          templateId={currentTemplate.templateId}
          role={data.role}
          templateCode={currentTemplate.templateCode}
          currentVersionNo={activeVersionNo}
          canEdit={canEdit}
          onSwitchedVersion={(switchedVerNo) => {
            setSaveBanner({
              tone: "pass",
              message: `สลับกลับมาใช้เวอร์ชัน v${switchedVerNo} เป็นเวอร์ชันปัจจุบันเรียบร้อยแล้ว`,
            });
            setActiveMainTab("steps");
            onVersionSwitched();
          }}
        />
      )}

      {animationStepIndex >= 0 && (
        <ChecklistAnimationGallery
          value={items[animationStepIndex].animationType}
          step={animationStepIndex + 1}
          onClose={() => setAnimationEditorId(null)}
          onSelect={(animationType) => {
            handleUpdateItem(animationStepIndex, { animationType });
            setAnimationEditorId(null);
          }}
        />
      )}

      {/* Topic "+ Defect" Picker Modal */}
      {defectPickerStepIdx !== null && items[defectPickerStepIdx] && (
        <TopicDefectPickerModal
          stepNumber={defectPickerStepIdx + 1}
          stepTitle={items[defectPickerStepIdx].title}
          catalog={catalog}
          selectedDefects={items[defectPickerStepIdx].defects ?? []}
          onConfirm={(next) => handleUpdateItemDefects(defectPickerStepIdx, next)}
          onClose={() => setDefectPickerStepIdx(null)}
        />
      )}

      {/* Topic "ตรวจอะไรบ้าง" Guide Modal */}
      {inspectGuideStepIdx !== null && items[inspectGuideStepIdx] && (
        <TopicInspectGuideModal
          stepNumber={inspectGuideStepIdx + 1}
          title={items[inspectGuideStepIdx].title}
          helpText={items[inspectGuideStepIdx].helpText}
          defects={resolveDefectsForItem(items[inspectGuideStepIdx])}
          onClose={() => setInspectGuideStepIdx(null)}
        />
      )}

      {/* Inline Master Defect Edit Modal (Two-Way Sync back to dbo.defects) */}
      {editingMasterDefect && (
        <EditMasterDefectModal
          defect={editingMasterDefect}
          onUpdated={(updated, message) => {
            setCatalog((prev) =>
              prev.map((d) => (d.defectId === updated.defectId ? updated : d)),
            );
            setSaveBanner({ tone: "pass", message });
          }}
          onClose={() => setEditingMasterDefect(null)}
        />
      )}

      {/* Common Master Checklist Pool Picker Modal */}
      {isTemplateModalOpen && (
        <ModalPortal
          ariaLabelledBy="template-modal-title"
          onBackdropClick={() => setIsTemplateModalOpen(false)}
        >
          {/* Modal Container */}
          <div className="relative w-full max-w-2xl lg:max-w-4xl 2xl:max-w-5xl bg-carbon-850 border border-carbon-700 rounded-panel shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-carbon-700 bg-carbon-800 flex items-start justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-ember-500/20 border border-ember-500/40 px-2 py-0.5 font-mono text-xs font-bold text-ember-300">
                    Step Library
                  </span>
                  <span className="text-xs text-ti-400">
                    {data.masterPool.length} หัวข้อมาตรฐาน
                  </span>
                </div>
                <h3 id="template-modal-title" className="text-base sm:text-lg font-bold text-ti-50">
                  เลือกข้อตรวจจากคลังข้อตรวจมาตรฐานกลาง
                </h3>
                <p className="text-xs text-ti-400">
                  แตะเพื่อเพิ่มเข้า{" "}
                  <strong className="text-ti-200">{templateName || templateCode}</strong>
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsTemplateModalOpen(false)}
                className="w-9 h-9 flex items-center justify-center rounded-control hover:bg-carbon-700 text-ti-400 hover:text-ti-100 transition-colors"
                aria-label="ปิดหน้าต่างคลังข้อตรวจ"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5">
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {data.masterPool.map((poolItem, idx) => {
                  const alreadyInList = items.some((it) => it.title === poolItem.title);
                  return (
                    <div
                      key={idx}
                      className={`flex flex-col justify-between gap-2.5 rounded-control border p-3 transition-colors ${
                        alreadyInList
                          ? "border-carbon-700 bg-carbon-900/50"
                          : "border-carbon-700/80 bg-carbon-900/90 hover:border-carbon-600"
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          {poolItem.topicCode && (
                            <span className="font-mono text-[10px] text-ember-400 bg-carbon-800 px-1.5 py-0.5 rounded border border-carbon-700">
                              {poolItem.topicCode}
                            </span>
                          )}
                          <span className="font-mono text-[10px] text-ti-400">
                            {ANIMATION_TYPE_LABELS[poolItem.animationType]}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-ti-100 line-clamp-2">
                          {poolItem.title}
                        </p>
                        {poolItem.helpText && (
                          <p className="text-[11px] text-ti-400 line-clamp-2">
                            {poolItem.helpText}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-carbon-800/80">
                        <span className="text-[10px] text-ti-400 font-mono">
                          {poolItem.inputType} · รูป: {poolItem.photoRule}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAddFromMasterPool(poolItem)}
                          className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            alreadyInList
                              ? "border border-carbon-600 bg-carbon-800 text-ti-300 hover:border-ember-400"
                              : "border border-ember-500/60 bg-ember-500/20 text-ember-300 hover:bg-ember-500 hover:text-carbon-900"
                          }`}
                        >
                          {alreadyInList ? "+ เพิ่มซ้ำ" : "+ เพิ่มเข้า Template"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-carbon-700 bg-carbon-800/90 flex items-center justify-between">
              <span className="text-xs text-ti-400">
                ปัจจุบันมี {items.length} ขั้นตอนใน Template นี้
              </span>
              <button
                type="button"
                onClick={() => setIsTemplateModalOpen(false)}
                className="h-9 px-4 rounded-control border border-carbon-600 bg-carbon-700 hover:bg-carbon-600 text-xs font-semibold text-ti-100 transition-colors"
              >
                เสร็จสิ้น
              </button>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}

function InlineTemplateHistoryPanel({
  templateId,
  role,
  templateCode,
  currentVersionNo,
  canEdit,
  onSwitchedVersion,
}: {
  templateId: number;
  role: TemplateRole;
  templateCode: string;
  currentVersionNo: number;
  canEdit: boolean;
  onSwitchedVersion: (versionNo: number) => void;
}) {
  const [subTab, setSubTab] = useState<"versions" | "audit">("versions");
  const [expandedVersionId, setExpandedVersionId] = useState<number | null>(null);
  const [confirmSwitchVer, setConfirmSwitchVer] = useState<{
    versionId: number;
    versionNo: number;
    itemCount: number;
  } | null>(null);
  const [isSwitching, setIsSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const { data, loading, error, reload } = useApiRead<ModelChecklistHistoryPayload>(
    `/api/master/model-checklists?history=1&templateId=${templateId}&role=${role}`,
  );

  const firstVersionId = data?.versions[0]?.versionId;
  const activeExpandedId = expandedVersionId ?? firstVersionId ?? null;

  async function handleExecuteSwitch(ver: { versionId: number; versionNo: number; itemCount: number }) {
    setIsSwitching(true);
    setSwitchError(null);
    try {
      const res = await fetch("/api/master/model-checklists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "switch_template_version",
          templateId,
          versionId: ver.versionId,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
      };
      if (res.ok && json.status === "done") {
        setConfirmSwitchVer(null);
        invalidateApiReads();
        onSwitchedVersion(ver.versionNo);
      } else {
        setSwitchError(json.message ?? "ไม่สามารถสลับเวอร์ชันได้");
      }
    } catch {
      setSwitchError("เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์");
    } finally {
      setIsSwitching(false);
    }
  }

  return (
    <div className="rounded-panel border border-carbon-700 bg-carbon-800 p-4 sm:p-5 space-y-4" role="tabpanel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-carbon-700 pb-3.5">
        <div className="space-y-0.5">
          <h2 className="text-sm sm:text-base font-semibold text-ti-50">
            ประวัติเวอร์ชันของ {templateCode}
          </h2>
          <p className="text-xs text-ti-400">
            ตรวจสอบลำดับข้อตรวจในแต่ละเวอร์ชัน และสามารถเลือกสลับกลับไปใช้เวอร์ชันเดิมได้ทันที
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-control border border-carbon-700 bg-carbon-900 p-1">
          <button
            type="button"
            onClick={() => setSubTab("versions")}
            className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
              subTab === "versions"
                ? "bg-ember-500 text-carbon-900"
                : "text-ti-300 hover:text-ti-100"
            }`}
          >
            ไทม์ไลน์เวอร์ชัน ({data?.versions.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("audit")}
            className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
              subTab === "audit"
                ? "bg-ember-500 text-carbon-900"
                : "text-ti-300 hover:text-ti-100"
            }`}
          >
            บันทึกการแก้ไข ({data?.auditLogs.length ?? 0})
          </button>
        </div>
      </div>

      {loading && !data && (
        <div className="space-y-3 py-6">
          <div className="h-20 rounded-panel bg-carbon-900/60 animate-pulse border border-carbon-700" />
          <div className="h-20 rounded-panel bg-carbon-900/60 animate-pulse border border-carbon-700" />
          <p className="text-center text-xs text-ti-400">กำลังโหลดประวัติเวอร์ชัน…</p>
        </div>
      )}

      {error && <LoadError message={error} onRetry={reload} />}

      {!loading && !error && data && (
        <>
          {subTab === "versions" && (
            <div className="space-y-3">
              {data.versions.length === 0 ? (
                <div className="rounded-panel border border-carbon-700 bg-carbon-900/50 p-6 text-center text-xs text-ti-400">
                  ยังไม่มีบันทึกเวอร์ชันในระบบ
                </div>
              ) : (
                data.versions.map((ver) => {
                  const isCurrent = ver.versionNo === currentVersionNo;
                  const isExpanded = activeExpandedId === ver.versionId;

                  return (
                    <div
                      key={ver.versionId}
                      className={`rounded-panel border transition-all ${
                        isCurrent
                          ? "border-ember-500/50 bg-carbon-900/80 shadow-sm"
                          : "border-carbon-700 bg-carbon-900/40 hover:border-carbon-600"
                      }`}
                    >
                      <div className="p-3.5 sm:p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2.5 py-1 rounded font-mono text-xs font-bold ${
                                isCurrent
                                  ? "bg-ember-500 text-carbon-900"
                                  : "bg-carbon-700 text-ti-100"
                              }`}
                            >
                              v{ver.versionNo}
                            </span>
                            {isCurrent && (
                              <span className="rounded-full bg-pass/20 border border-pass/40 px-2 py-0.5 text-[10px] font-semibold text-pass">
                                เวอร์ชันที่ใช้งานปัจจุบัน
                              </span>
                            )}
                            <span className="text-xs text-ti-400">
                              · {ver.itemCount} ขั้นตอน
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {canEdit && !isCurrent && (
                              <button
                                type="button"
                                disabled={isSwitching}
                                onClick={() =>
                                  setConfirmSwitchVer({
                                    versionId: ver.versionId,
                                    versionNo: ver.versionNo,
                                    itemCount: ver.itemCount,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 rounded-control border border-ember-500/60 bg-ember-500/15 hover:bg-ember-500 hover:text-carbon-900 px-2.5 py-1 text-xs font-semibold text-ember-300 transition-colors shadow-sm"
                                title={`สลับกลับมาใช้เวอร์ชัน v${ver.versionNo} เป็นเวอร์ชันปัจจุบัน`}
                              >
                                <svg
                                  className="w-3.5 h-3.5"
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  stroke="currentColor"
                                >
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                                  />
                                </svg>
                                <span>ตั้งเป็นเวอร์ชันปัจจุบัน</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setExpandedVersionId(isExpanded ? 0 : ver.versionId)
                              }
                              className="text-xs text-ember-400 hover:text-ember-300 font-medium inline-flex items-center gap-1"
                            >
                              <span>{isExpanded ? "ซ่อนลำดับข้อตรวจ" : "ดูลำดับข้อตรวจ"}</span>
                              <svg
                                className={`w-3.5 h-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                              >
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                              </svg>
                            </button>
                          </div>
                        </div>

                        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-ti-300">
                          <div className="flex items-center gap-1.5">
                            <span className="text-ti-400">เผยแพร่เมื่อ: </span>
                            <span className="font-mono text-ti-100 font-medium">
                              {ver.publishedAt
                                ? new Date(ver.publishedAt).toLocaleString("th-TH", {
                                    year: "numeric",
                                    month: "short",
                                    day: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    second: "2-digit",
                                  }) + " น."
                                : "—"}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-ti-400">ผู้เผยแพร่: </span>
                            <span className="text-ti-100 font-medium">
                              {ver.publishedByName
                                ? `${ver.publishedByName} (${ver.publishedByCode ?? ""})`
                                : ver.publishedByCode ?? "ระบบ (System Seed)"}
                            </span>
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-carbon-700/70 bg-carbon-950/40 p-3 sm:p-4 space-y-2">
                          <h3 className="text-xs font-semibold text-ti-200">
                            ลำดับรายการข้อตรวจในเวอร์ชัน v{ver.versionNo}
                          </h3>
                          <ul className="divide-y divide-carbon-800 text-xs">
                            {ver.items.map((item) => (
                              <li key={item.seq} className="py-2 first:pt-0 last:pb-0 flex items-start gap-2.5">
                                <span className="w-5 h-5 rounded-full bg-carbon-700 flex items-center justify-center font-mono text-[10px] text-ti-300 shrink-0 mt-0.5">
                                  {item.seq}
                                </span>
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {item.topicCode && (
                                      <span className="font-mono text-[10px] text-ember-400/90 bg-carbon-800 px-1.5 py-0.2 rounded border border-carbon-700">
                                        {item.topicCode}
                                      </span>
                                    )}
                                    <span className="font-medium text-ti-100">{item.title}</span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-ti-400">
                                    <span>ชนิด: {item.inputType}</span>
                                    {item.isRequired && <span className="text-ember-400">· บังคับตรวจ</span>}
                                    {item.photoRule !== "NONE" && <span>· รูป: {item.photoRule}</span>}
                                    {item.videoRule !== "NONE" && <span>· วิดีโอ: {item.videoRule}</span>}
                                    {item.defects && item.defects.length > 0 && (
                                      <span className="text-cyan-300">
                                        · {item.defects.length} Defect
                                      </span>
                                    )}
                                  </div>
                                  {item.defects && item.defects.length > 0 && (
                                    <div className="flex flex-wrap gap-1 pt-1">
                                      {item.defects.slice(0, 6).map((d, dIdx) => (
                                        <span
                                          key={`${d.defectId}-${dIdx}`}
                                          className="rounded border border-carbon-700 bg-carbon-900 px-1.5 py-0.5 text-[10px] text-ti-300"
                                        >
                                          {d.nameTh}
                                        </span>
                                      ))}
                                      {item.defects.length > 6 && (
                                        <span className="text-[10px] text-ti-400">
                                          +{item.defects.length - 6} รายการ
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {subTab === "audit" && (
            <div className="space-y-3">
              {data.auditLogs.length === 0 ? (
                <div className="rounded-panel border border-carbon-700 bg-carbon-900/50 p-6 text-center text-xs text-ti-400">
                  ยังไม่มีบันทึกการแก้ไขของ Template นี้
                </div>
              ) : (
                <div className="space-y-2.5">
                  {data.auditLogs.map((log) => {
                    const isSwitch =
                      log.description?.includes("สลับ") ||
                      log.action === "checklist_template.switch_version";
                    const isCreate =
                      log.action === "master.create" ||
                      log.description?.includes("สร้างเทมเพลต");
                    return (
                      <div
                        key={log.id}
                        className="rounded-panel border border-carbon-700 bg-carbon-900/70 p-3.5 space-y-2 text-xs hover:border-carbon-600 transition-colors"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-carbon-800 pb-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded px-2 py-0.5 font-mono text-[11px] font-bold ${
                                isSwitch
                                  ? "bg-amber-500/20 border border-amber-500/40 text-amber-300"
                                  : isCreate
                                  ? "bg-pass/20 border border-pass/40 text-pass"
                                  : "bg-carbon-700 text-ti-100"
                              }`}
                            >
                              {isSwitch
                                ? "สลับเวอร์ชันใช้งาน"
                                : isCreate
                                ? "สร้างเทมเพลตใหม่"
                                : "บันทึกแก้ไขเวอร์ชัน"}
                            </span>
                            {log.versionNo && (
                              <span className="rounded bg-carbon-800 border border-carbon-700 px-1.5 py-0.5 font-mono text-[11px] text-ti-200">
                                v{log.versionNo}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-ti-300">
                            {new Date(log.at).toLocaleString("th-TH", {
                              year: "numeric",
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            })}{" "}
                            น.
                          </span>
                        </div>

                        {log.description && (
                          <p className="text-xs font-medium text-ti-100">
                            {log.description}
                          </p>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-ti-300 pt-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-ti-400">ผู้ดำเนินการ: </span>
                            <span className="font-medium text-ti-100">
                              {log.actorName
                                ? `${log.actorName} (${log.actorCode ?? ""})`
                                : log.actorCode ?? "ไม่ระบุ"}
                            </span>
                          </div>
                          {log.ip && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-ti-400">IP: </span>
                              <span className="font-mono text-ti-300">{log.ip}</span>
                            </div>
                          )}
                          {log.itemCount && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-ti-400">จำนวนขั้นตอน: </span>
                              <span className="text-ti-200">{log.itemCount} ข้อ</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Confirm Switch Version Modal */}
      {confirmSwitchVer && (
        <ModalPortal
          onBackdropClick={() => !isSwitching && setConfirmSwitchVer(null)}
        >
          <div className="relative w-full max-w-md bg-carbon-850 border border-carbon-700 rounded-panel p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-ember-500/20 border border-ember-500/40 flex items-center justify-center text-ember-300 shrink-0">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-ti-50">
                  ยืนยันการสลับเวอร์ชันปัจจุบัน
                </h3>
                <p className="text-xs text-ti-300 leading-relaxed">
                  คุณต้องการเปลี่ยนเวอร์ชันที่ใช้งานของ Template นี้เป็น{" "}
                  <strong className="text-ember-300 font-mono">v{confirmSwitchVer.versionNo}</strong>{" "}
                  ({confirmSwitchVer.itemCount} ขั้นตอน) ใช่หรือไม่?
                </p>
                <p className="text-[11px] text-ti-400 mt-1 bg-carbon-900/60 p-2.5 rounded border border-carbon-700">
                  แผนตรวจที่กำลังดำเนินการ (Open / In Progress) จะเปลี่ยนมาใช้เวอร์ชันนี้ทันที
                </p>
              </div>
            </div>

            {switchError && (
              <p className="text-xs text-fail bg-fail/10 border border-fail/40 rounded p-2">
                {switchError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-carbon-700/60">
              <button
                type="button"
                disabled={isSwitching}
                onClick={() => setConfirmSwitchVer(null)}
                className="h-9 px-3.5 rounded-control border border-carbon-600 bg-carbon-800 hover:bg-carbon-700 text-xs text-ti-200"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isSwitching}
                onClick={() => handleExecuteSwitch(confirmSwitchVer)}
                className="h-9 px-4 rounded-control bg-ember-500 hover:bg-ember-400 text-carbon-900 text-xs font-semibold shadow-sm disabled:opacity-50"
              >
                {isSwitching ? "กำลังสลับ..." : "ยืนยันตั้งเป็นเวอร์ชันปัจจุบัน"}
              </button>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
