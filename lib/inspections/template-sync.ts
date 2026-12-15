import { defectRowKey as templateDefectRowKey, isItemDone, matchesDefect } from "@/lib/inspections/rules";
import {
  confirmedDraftIndex,
  emptyInspectionDraft,
  type DraftCheckChoice,
  type InspectionDraft,
} from "@/lib/inspections/draft";
import type {
  InspectionItem,
  InspectionPhoto,
  InspectionTemplateData,
  ItemAnswer,
  SelectedDefect,
} from "@/lib/inspections/types";

export type TemplateUpdateKind =
  | "up_to_date"
  | "same_template_updated"
  | "different_template";

export type TemplateVersionSummary = {
  templateId: number;
  templateCode: string;
  templateName: string;
  versionId: number;
  versionNo: number;
  publishedAt?: string | null;
  publishedByName?: string | null;
};

export type TemplateUpdateDiffSummary = {
  addedItemCount: number;
  removedItemCount: number;
  addedDefectCount: number;
  removedDefectCount: number;
  affectedStepSeqs: number[];
};

export type InspectionTemplateStatus = {
  kind: TemplateUpdateKind;
  current: TemplateVersionSummary;
  latest: TemplateVersionSummary;
  diff: TemplateUpdateDiffSummary | null;
};

export type MigratedDraftResult = {
  draft: InspectionDraft;
  diff: TemplateUpdateDiffSummary;
  preservedItemCount: number;
  reopenedStepSeqs: number[];
  nextCurrentIndex: number;
};

export { templateDefectRowKey };

function normalizeCode(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Match checklist items from an old template version to a new template version.
 * Uses strict identity signals (id -> unique topicCode -> normalized title) and intentionally
 * avoids matching blindly by sequence number so newly inserted steps never inherit old answers.
 */
export function matchTemplateItems(
  oldItems: readonly InspectionItem[],
  newItems: readonly InspectionItem[],
): Map<number, InspectionItem> {
  const matches = new Map<number, InspectionItem>();
  const usedNewIds = new Set<number>();

  // Pass 1: exact item.id match
  const newById = new Map(newItems.map((it) => [it.id, it]));
  for (const oldItem of oldItems) {
    const exact = newById.get(oldItem.id);
    if (exact && !usedNewIds.has(exact.id)) {
      matches.set(oldItem.id, exact);
      usedNewIds.add(exact.id);
    }
  }

  // Pass 2: unique non-empty topicCode match
  const oldCodeCounts = new Map<string, number>();
  const newCodeBuckets = new Map<string, InspectionItem[]>();
  for (const oldItem of oldItems) {
    if (matches.has(oldItem.id)) continue;
    const code = normalizeCode(oldItem.topicCode);
    if (code) oldCodeCounts.set(code, (oldCodeCounts.get(code) ?? 0) + 1);
  }
  for (const newItem of newItems) {
    if (usedNewIds.has(newItem.id)) continue;
    const code = normalizeCode(newItem.topicCode);
    if (!code) continue;
    const list = newCodeBuckets.get(code) ?? [];
    list.push(newItem);
    newCodeBuckets.set(code, list);
  }
  for (const oldItem of oldItems) {
    if (matches.has(oldItem.id)) continue;
    const code = normalizeCode(oldItem.topicCode);
    if (!code || oldCodeCounts.get(code) !== 1) continue;
    const candidates = newCodeBuckets.get(code);
    if (candidates && candidates.length === 1 && !usedNewIds.has(candidates[0].id)) {
      matches.set(oldItem.id, candidates[0]);
      usedNewIds.add(candidates[0].id);
    }
  }

  // Pass 3: normalized title match (in sequence order for remaining unmatched items)
  const newTitleQueues = new Map<string, InspectionItem[]>();
  for (const newItem of newItems) {
    if (usedNewIds.has(newItem.id)) continue;
    const title = normalizeText(newItem.title);
    if (!title) continue;
    const queue = newTitleQueues.get(title) ?? [];
    queue.push(newItem);
    newTitleQueues.set(title, queue);
  }
  for (const oldItem of oldItems) {
    if (matches.has(oldItem.id)) continue;
    const title = normalizeText(oldItem.title);
    const queue = newTitleQueues.get(title);
    const candidate = queue?.find((it) => !usedNewIds.has(it.id));
    if (candidate) {
      matches.set(oldItem.id, candidate);
      usedNewIds.add(candidate.id);
    }
  }

  return matches;
}

type DefectMatch = {
  oldIndex: number;
  oldDefect: SelectedDefect;
  newIndex: number;
  newDefect: SelectedDefect;
};

/**
 * Match defect rows within a matched checklist item from old version -> new version.
 * Priority: exact itemDefectId -> (defectId + normalized part) -> unique defectId fallback.
 */
export function matchItemDefects(
  oldDefects: readonly SelectedDefect[],
  newDefects: readonly SelectedDefect[],
): DefectMatch[] {
  const results: DefectMatch[] = [];
  const usedOld = new Set<number>();
  const usedNew = new Set<number>();

  // Pass 1: exact itemDefectId
  for (let oi = 0; oi < oldDefects.length; oi++) {
    const od = oldDefects[oi];
    if (od.itemDefectId == null) continue;
    const ni = newDefects.findIndex(
      (nd, idx) => !usedNew.has(idx) && nd.itemDefectId != null && nd.itemDefectId === od.itemDefectId,
    );
    if (ni >= 0) {
      usedOld.add(oi);
      usedNew.add(ni);
      results.push({ oldIndex: oi, oldDefect: od, newIndex: ni, newDefect: newDefects[ni] });
    }
  }

  // Pass 2: (defectId + normalized part)
  for (let oi = 0; oi < oldDefects.length; oi++) {
    if (usedOld.has(oi)) continue;
    const od = oldDefects[oi];
    const oldPart = normalizeText(od.part);
    const ni = newDefects.findIndex(
      (nd, idx) =>
        !usedNew.has(idx) &&
        nd.defectId === od.defectId &&
        normalizeText(nd.part) === oldPart,
    );
    if (ni >= 0) {
      usedOld.add(oi);
      usedNew.add(ni);
      results.push({ oldIndex: oi, oldDefect: od, newIndex: ni, newDefect: newDefects[ni] });
    }
  }

  // Pass 3: unique defectId fallback (e.g. Head QC renamed the part text of an existing defect)
  for (let oi = 0; oi < oldDefects.length; oi++) {
    if (usedOld.has(oi)) continue;
    const od = oldDefects[oi];
    const matchingNewIndices: number[] = [];
    for (let ni = 0; ni < newDefects.length; ni++) {
      if (!usedNew.has(ni) && newDefects[ni].defectId === od.defectId) {
        matchingNewIndices.push(ni);
      }
    }
    const matchingOldCount = oldDefects.filter(
      (other, idx) => !usedOld.has(idx) && other.defectId === od.defectId,
    ).length;
    if (matchingNewIndices.length === 1 && matchingOldCount === 1) {
      const ni = matchingNewIndices[0];
      usedOld.add(oi);
      usedNew.add(ni);
      results.push({ oldIndex: oi, oldDefect: od, newIndex: ni, newDefect: newDefects[ni] });
    }
  }

  return results;
}

/** Compute added/removed items and defects between two versions of a template. */
export function computeTemplateDiff(
  oldTemplate: Pick<InspectionTemplateData, "items" | "itemDefects">,
  newTemplate: Pick<InspectionTemplateData, "items" | "itemDefects">,
): TemplateUpdateDiffSummary {
  const itemMatches = matchTemplateItems(oldTemplate.items, newTemplate.items);
  const matchedNewIds = new Set(Array.from(itemMatches.values()).map((it) => it.id));

  let addedItemCount = 0;
  let removedItemCount = 0;
  let addedDefectCount = 0;
  let removedDefectCount = 0;
  const affectedSeqs = new Set<number>();

  for (const oldItem of oldTemplate.items) {
    const newItem = itemMatches.get(oldItem.id);
    const oldDefects = oldTemplate.itemDefects[oldItem.id] ?? [];
    if (!newItem) {
      removedItemCount += 1;
      removedDefectCount += oldDefects.length;
      continue;
    }
    const newDefects = newTemplate.itemDefects[newItem.id] ?? [];
    const defectMatches = matchItemDefects(oldDefects, newDefects);
    const addedHere = newDefects.length - defectMatches.length;
    const removedHere = oldDefects.length - defectMatches.length;
    if (addedHere > 0) {
      addedDefectCount += addedHere;
      affectedSeqs.add(newItem.seq);
    }
    if (removedHere > 0) {
      removedDefectCount += removedHere;
    }
  }

  for (const newItem of newTemplate.items) {
    if (!matchedNewIds.has(newItem.id)) {
      addedItemCount += 1;
      addedDefectCount += (newTemplate.itemDefects[newItem.id] ?? []).length;
      affectedSeqs.add(newItem.seq);
    }
  }

  return {
    addedItemCount,
    removedItemCount,
    addedDefectCount,
    removedDefectCount,
    affectedStepSeqs: Array.from(affectedSeqs).sort((a, b) => a - b),
  };
}

function findingMatchesOldDefect(finding: SelectedDefect, oldDefect: SelectedDefect): boolean {
  if (finding.itemDefectId != null && oldDefect.itemDefectId != null) {
    return finding.itemDefectId === oldDefect.itemDefectId;
  }
  return (
    finding.defectId === oldDefect.defectId &&
    normalizeText(finding.part) === normalizeText(oldDefect.part)
  );
}

function deriveOldChecksFromAnswer(
  oldDefects: readonly SelectedDefect[],
  oldAnswer: ItemAnswer | undefined,
): Record<string, DraftCheckChoice> {
  const derived: Record<string, DraftCheckChoice> = {};
  if (!oldAnswer?.status || oldDefects.length === 0) return derived;
  if (oldAnswer.status === "NORMAL") {
    oldDefects.forEach((d, idx) => {
      const key = templateDefectRowKey(d, idx);
      derived[key] = oldAnswer.naDefectKeys?.includes(key) ? "NA" : "PASS";
    });
  } else if (oldAnswer.status === "NA") {
    oldDefects.forEach((d, idx) => {
      derived[templateDefectRowKey(d, idx)] = "NA";
    });
  } else if (oldAnswer.status === "FAIL") {
    const ngList = oldAnswer.defects ?? [];
    oldDefects.forEach((d, idx) => {
      const isNg = ngList.some((f) => findingMatchesOldDefect(f, d));
      const key = templateDefectRowKey(d, idx);
      derived[key] = isNg ? "NG" : oldAnswer.naDefectKeys?.includes(key) ? "NA" : "PASS";
    });
  }
  return derived;
}

function migratePhotoList(
  photos: readonly InspectionPhoto[] | undefined,
  oldToNewItemDefectId: ReadonlyMap<number, number | null>,
  newDefect?: SelectedDefect,
): InspectionPhoto[] | undefined {
  if (!photos) return undefined;
  return photos.map((photo) => {
    if (newDefect) {
      return {
        ...photo,
        defectId: newDefect.defectId,
        itemDefectId: newDefect.itemDefectId ?? null,
        part: newDefect.part ?? null,
      };
    }
    if (photo.itemDefectId != null && oldToNewItemDefectId.has(photo.itemDefectId)) {
      return {
        ...photo,
        itemDefectId: oldToNewItemDefectId.get(photo.itemDefectId) ?? null,
      };
    }
    return { ...photo };
  });
}

/**
 * Migrate an in-progress InspectionDraft from an older template version to a newer version
 * of the SAME template, preserving checked PASS/NG/NA states, NG findings, photos, videos,
 * measured values, and notes, while leaving newly added defects/items unchecked for review.
 */
export function migrateInspectionDraftToTemplate(
  oldTemplate: Pick<InspectionTemplateData, "items" | "itemDefects">,
  newTemplate: Pick<InspectionTemplateData, "items" | "itemDefects">,
  currentDraft: InspectionDraft,
  nowIso: string = new Date().toISOString(),
): MigratedDraftResult {
  const itemMatches = matchTemplateItems(oldTemplate.items, newTemplate.items);
  const diff = computeTemplateDiff(oldTemplate, newTemplate);

  const nextDraft: InspectionDraft = {
    ...emptyInspectionDraft(),
    overviewVideo: currentDraft.overviewVideo,
    updatedAt: nowIso,
  };
  const oldConfirmed = new Set(currentDraft.confirmedItemIds);
  const reopenedSeqs = new Set<number>();
  let preservedItemCount = 0;

  for (const oldItem of oldTemplate.items) {
    const newItem = itemMatches.get(oldItem.id);
    if (!newItem) continue;

    const oldAnswer = currentDraft.answers[oldItem.id];
    const oldChecksRaw = currentDraft.checksByItem[oldItem.id];
    const hasOldChecks = Boolean(oldChecksRaw && Object.keys(oldChecksRaw).length > 0);
    const oldDefects = oldTemplate.itemDefects[oldItem.id] ?? [];
    const newDefects = newTemplate.itemDefects[newItem.id] ?? [];

    if (!oldAnswer && !hasOldChecks && !oldConfirmed.has(oldItem.id)) {
      continue;
    }

    if (newDefects.length > 0) {
      const defectMatches = matchItemDefects(oldDefects, newDefects);
      const effectiveOldChecks = hasOldChecks
        ? oldChecksRaw!
        : deriveOldChecksFromAnswer(oldDefects, oldAnswer);

      const newChecks: Record<string, DraftCheckChoice> = {};
      const oldToNewItemDefectId = new Map<number, number | null>();
      const matchByOldIndex = new Map<number, DefectMatch>();

      for (const m of defectMatches) {
        matchByOldIndex.set(m.oldIndex, m);
        if (m.oldDefect.itemDefectId != null) {
          oldToNewItemDefectId.set(m.oldDefect.itemDefectId, m.newDefect.itemDefectId ?? null);
        }
        const oldKey = templateDefectRowKey(m.oldDefect, m.oldIndex);
        const choice = effectiveOldChecks[oldKey];
        if (choice) {
          newChecks[templateDefectRowKey(m.newDefect, m.newIndex)] = choice;
        }
      }

      // Migrate recorded NG findings (preserving inspector photos, measuredValue, causeTag, locationNote)
      const migratedFindings: SelectedDefect[] = [];
      for (const finding of oldAnswer?.defects ?? []) {
        let matchedNew: SelectedDefect | null = null;
        for (let oi = 0; oi < oldDefects.length; oi++) {
          if (findingMatchesOldDefect(finding, oldDefects[oi])) {
            matchedNew = matchByOldIndex.get(oi)?.newDefect ?? null;
            if (matchedNew) break;
          }
        }
        if (!matchedNew) {
          // Fallback: match directly against newDefects by (defectId + part)
          matchedNew =
            newDefects.find(
              (nd) =>
                nd.defectId === finding.defectId &&
                normalizeText(nd.part) === normalizeText(finding.part),
            ) ?? null;
        }
        if (!matchedNew) continue;

        const mergedFinding: SelectedDefect = {
          ...matchedNew,
          measuredValue: finding.measuredValue ?? null,
          causeTag: finding.causeTag ?? matchedNew.causeTag ?? null,
          locationNote: finding.locationNote ?? null,
          photos: migratePhotoList(finding.photos, oldToNewItemDefectId, matchedNew),
        };
        migratedFindings.push(mergedFinding);

        // Ensure corresponding row check is marked NG
        const matchedIdx = newDefects.findIndex(
          (nd) =>
            (nd.itemDefectId != null && nd.itemDefectId === matchedNew!.itemDefectId) ||
            (nd.defectId === matchedNew!.defectId && normalizeText(nd.part) === normalizeText(matchedNew!.part)),
        );
        if (matchedIdx >= 0) {
          newChecks[templateDefectRowKey(matchedNew, matchedIdx)] = "NG";
        }
      }

      const checkedCount = newDefects.filter((d, idx) => Boolean(newChecks[templateDefectRowKey(d, idx)])).length;
      const allNewChecked = checkedCount === newDefects.length;
      const allNa =
        allNewChecked &&
        newDefects.every((d, idx) => newChecks[templateDefectRowKey(d, idx)] === "NA");

      const migratedStatus: ItemAnswer["status"] = !allNewChecked
        ? null
        : migratedFindings.length > 0
          ? "FAIL"
          : allNa
            ? "NA"
            : "NORMAL";

      const migratedPhotos = migratePhotoList(oldAnswer?.photos, oldToNewItemDefectId);

      if (Object.keys(newChecks).length > 0) {
        nextDraft.checksByItem[newItem.id] = newChecks;
      }

      if (oldAnswer || Object.keys(newChecks).length > 0) {
        nextDraft.answers[newItem.id] = {
          status: migratedStatus,
          naDefectKeys: Object.keys(newChecks).filter((key) => newChecks[key] === "NA"),
          ...(oldAnswer?.value !== undefined ? { value: oldAnswer.value } : {}),
          ...(oldAnswer?.remark !== undefined ? { remark: oldAnswer.remark } : {}),
          ...(migratedFindings.length > 0 ? { defects: migratedFindings } : {}),
          ...(migratedPhotos && migratedPhotos.length > 0 ? { photos: migratedPhotos } : {}),
          ...(oldAnswer?.video !== undefined ? { video: oldAnswer.video } : {}),
          defectVideos: defectMatches.flatMap(({ oldDefect, newDefect }) => {
            const clip = oldAnswer?.defectVideos?.find((video) => matchesDefect(video, oldDefect));
            return clip ? [{ ...clip, defectId: newDefect.defectId, itemDefectId: newDefect.itemDefectId, part: newDefect.part }] : [];
          }),
        };
        preservedItemCount += 1;
      }

      if (oldConfirmed.has(oldItem.id)) {
        if (allNewChecked && migratedStatus !== null && isItemDone({ ...newItem, defectBindings: newDefects }, nextDraft.answers[newItem.id])) {
          nextDraft.confirmedItemIds.push(newItem.id);
        } else {
          reopenedSeqs.add(newItem.seq);
        }
      } else if (oldAnswer?.status != null && !allNewChecked) {
        reopenedSeqs.add(newItem.seq);
      }
    } else {
      // Standard item without per-defect checklist rows
      if (oldAnswer) {
        nextDraft.answers[newItem.id] = { ...oldAnswer };
        preservedItemCount += 1;
      }
      if (oldConfirmed.has(oldItem.id) && oldAnswer?.status != null) {
        nextDraft.confirmedItemIds.push(newItem.id);
      }
    }
  }

  // Keep inspector on the same logical step whenever possible
  let nextCurrentIndex = confirmedDraftIndex(newTemplate.items, nextDraft);
  if (currentDraft.currentItemId != null) {
    const matchedCurrent = itemMatches.get(currentDraft.currentItemId);
    if (matchedCurrent) {
      const idx = newTemplate.items.findIndex((it) => it.id === matchedCurrent.id);
      if (idx >= 0) {
        nextDraft.currentItemId = matchedCurrent.id;
        nextCurrentIndex = idx;
      }
    }
  }
  if (nextDraft.currentItemId == null && newTemplate.items[nextCurrentIndex]) {
    nextDraft.currentItemId = newTemplate.items[nextCurrentIndex].id;
  }

  return {
    draft: nextDraft,
    diff,
    preservedItemCount,
    reopenedStepSeqs: Array.from(reopenedSeqs).sort((a, b) => a - b),
    nextCurrentIndex,
  };
}
