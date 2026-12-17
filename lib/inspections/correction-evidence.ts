import { overviewEvidenceRequired, readOverviewVideo } from "@/lib/inspections/overview-rules";
import { reworkResult } from "@/lib/inspections/rework";
import {
  defectRowKey, evalUnitResult, matchesDefect, missingUnitPhotoSlots, requiresDefectPhoto,
  requiresDefectVideo, requiresOverview, requiresTopicVideo, UNIT_PHOTO_SLOT_LABELS,
} from "@/lib/inspections/rules";
import type {
  InspectionItem, InspectionVideo, ItemAnswer, OverviewEvidenceRules, SelectedDefect, UnitPhotoSlot, UnitResult,
} from "@/lib/inspections/types";

export const CORRECTION_MAX_BODY_BYTES = 25 * 1024 * 1024;
const MAX_PHOTO_LENGTH = 2 * 1024 * 1024;
const MAX_VIDEO_LENGTH = 8 * 1024 * 1024;

export type CorrectionMedia = Record<string, { photo?: string; video?: InspectionVideo }>;
export type CorrectionCapture = {
  key: string;
  label: string;
  photo: boolean;
  video: boolean;
  binding?: SelectedDefect;
  slot?: UnitPhotoSlot;
  unit?: boolean;
  pass?: boolean;
};

export type CorrectionOverview = {
  result: UnitResult;
  roundNo: number;
  rules?: OverviewEvidenceRules;
  photoSlots: UnitPhotoSlot[];
  hasVideo: boolean;
};

export function correctionUnitResult(items: readonly InspectionItem[], answers: Record<number, ItemAnswer>, roundNo: number) {
  return roundNo > 1 ? reworkResult(answers) : evalUnitResult(items, answers, { role: "QC" }).result;
}

export function correctionPointChoice(answer: ItemAnswer, binding: SelectedDefect, index: number): "PASS" | "NG" | "NA" {
  if (answer.status === "NA" || answer.naDefectKeys?.includes(defectRowKey(binding, index))) return "NA";
  return answer.status === "FAIL" && answer.defects?.some((finding) => matchesDefect(finding, binding)) ? "NG" : "PASS";
}

export function correctionCaptures(
  item: InspectionItem,
  before: ItemAnswer,
  after: ItemAnswer,
  overview: CorrectionOverview,
  result: UnitResult,
): CorrectionCapture[] {
  const captures: CorrectionCapture[] = [];
  const points = (item.defectBindings ?? []).flatMap((binding, index) => {
    const key = defectRowKey(binding, index);
    const next = correctionPointChoice(after, binding, index);
    if (correctionPointChoice(before, binding, index) === next) return [];
    return [{
      key, label: [binding.nameTh, binding.part].filter(Boolean).join(" · "), binding,
      pass: next === "PASS", photo: requiresDefectPhoto(binding, next), video: requiresDefectVideo(binding, next),
    }];
  });
  captures.push(...points.filter(({ photo, video }) => photo || video));
  if (before.status !== after.status || points.length > 0) {
    const photo = requiresOverview(item, after.status) ||
      (after.status === "FAIL" && !item.defectBindings?.length);
    const video = requiresTopicVideo(item, after.status);
    if (photo || video) captures.push({ key: "topic", label: "หลักฐานภาพรวมของหัวข้อ", photo, video });
  }
  if (result !== overview.result) {
    const slots = overview.photoSlots.map((slot) => ({ slot, uri: "existing", label: "", timestamp: "" }));
    for (const slot of missingUnitPhotoSlots(result, slots, "QC", overview.roundNo > 1 ? undefined : overview.rules?.photoRule)) {
      captures.push({ key: `unit:${slot}`, label: UNIT_PHOTO_SLOT_LABELS[slot], photo: true, video: false, unit: true, slot });
    }
    if (overview.roundNo === 1 && !overview.hasVideo && overviewEvidenceRequired(overview.rules?.videoRule, result)) {
      captures.push({ key: "unit:video", label: "วิดีโอภาพรวมของเครื่อง", photo: false, video: true, unit: true });
    }
  }
  return captures;
}

export function parseCorrectionMedia(raw: string): CorrectionMedia | null {
  if (!raw) return {};
  if (raw.length > CORRECTION_MAX_BODY_BYTES) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed);
    if (entries.length > 30) return null;
    const media: CorrectionMedia = Object.create(null);
    for (const [key, entry] of entries) {
      if (key.length > 160 || !entry || typeof entry !== "object" || Array.isArray(entry)) return null;
      const { photo, video } = entry as { photo?: unknown; video?: unknown };
      if (photo !== undefined && (typeof photo !== "string" || photo.length > MAX_PHOTO_LENGTH ||
          !/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+=*$/i.test(photo))) return null;
      const clip = video === undefined ? undefined : readOverviewVideo(video);
      if (video !== undefined && (!clip || clip.uri.length > MAX_VIDEO_LENGTH)) return null;
      if (photo || clip) media[key] = { photo, video: clip ?? undefined };
    }
    return media;
  } catch {
    return null;
  }
}
