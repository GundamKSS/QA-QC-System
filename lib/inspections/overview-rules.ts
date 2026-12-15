import type { InspectionVideo, OverviewEvidenceRules, PhotoRule, UnitResult } from "@/lib/inspections/types";

export function parseOverviewRules(value: unknown): OverviewEvidenceRules | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { photoRule, videoRule } = value as Record<string, unknown>;
  const valid = (rule: unknown): rule is PhotoRule => rule === "NONE" || rule === "ALWAYS" || rule === "ON_FAIL";
  return { photoRule: valid(photoRule) ? photoRule : undefined, videoRule: valid(videoRule) ? videoRule : undefined };
}

export function overviewEvidenceRequired(rule: PhotoRule | undefined, result: UnitResult) {
  return rule === "ALWAYS" || (rule === "ON_FAIL" && result === "NOT_PASSED");
}

export function readOverviewVideo(value: unknown): InspectionVideo | null {
  if (!value || typeof value !== "object") return null;
  const video = value as Partial<InspectionVideo>;
  if (typeof video.uri !== "string" || !/^data:video\/(webm|mp4)(?:;codecs=[^;,]+)?;base64,[a-zA-Z0-9+/=]+$/.test(video.uri)) return null;
  if (typeof video.durationSeconds !== "number" || !Number.isFinite(video.durationSeconds) ||
      video.durationSeconds < 0 || video.durationSeconds > 20) return null;
  return { uri: video.uri, durationSeconds: video.durationSeconds };
}
