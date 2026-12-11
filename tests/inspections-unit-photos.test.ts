import { describe, expect, it } from "vitest";
import {
  estimateDataUrlBytes,
  formatPhotoWatermarkLines,
  formatWatermarkTimestamp,
} from "@/lib/inspections/photo-watermark";
import {
  formatMissingUnitPhotosMessage,
  missingUnitPhotoSlots,
  normalizeUnitPhotos,
  requiresUnitPhotos,
  shouldOfferUnitPhotos,
} from "@/lib/inspections/rules";
import {
  REQUIRED_UNIT_PHOTO_SLOTS,
  type UnitWalkaroundPhoto,
} from "@/lib/inspections/types";

function make4Photos(): UnitWalkaroundPhoto[] {
  return REQUIRED_UNIT_PHOTO_SLOTS.map((slot) => ({
    slot,
    label: slot,
    uri: `data:image/jpeg;base64,${Buffer.from(`img-${slot}`).toString("base64")}`,
    timestamp: "2026-11-24T08:30:00.000Z",
  }));
}

describe("Unit Walkaround Photos Rules & Watermark", () => {
  it("offers unit photos only on PASS and CONCESSION (not NOT_PASSED)", () => {
    expect(shouldOfferUnitPhotos("PASS")).toBe(true);
    expect(shouldOfferUnitPhotos("CONCESSION")).toBe(true);
    expect(shouldOfferUnitPhotos("NOT_PASSED")).toBe(false);
  });

  it("requires 4 walkaround photos for QC PASS/CONCESSION and leaves QA optional", () => {
    expect(requiresUnitPhotos("PASS", "QC")).toBe(true);
    expect(requiresUnitPhotos("CONCESSION", "QC")).toBe(true);
    expect(requiresUnitPhotos("NOT_PASSED", "QC")).toBe(false);

    expect(requiresUnitPhotos("PASS", "QA")).toBe(false);
    expect(requiresUnitPhotos("CONCESSION", "QA")).toBe(false);
    expect(requiresUnitPhotos("NOT_PASSED", "QA")).toBe(false);
  });

  it("detects missing required 4 angles for QC and formats Thai error message", () => {
    const partial: UnitWalkaroundPhoto[] = [
      {
        slot: "FRONT",
        label: "ด้านหน้า",
        uri: "data:image/jpeg;base64,AAA",
        timestamp: "2026-11-24T08:30:00.000Z",
      },
      {
        slot: "EXTRA_1",
        label: "เนมเพลท",
        uri: "data:image/jpeg;base64,BBB",
        timestamp: "2026-11-24T08:31:00.000Z",
      },
    ];

    const missing = missingUnitPhotoSlots("PASS", partial, "QC");
    expect(missing).toEqual(["BACK", "LEFT", "RIGHT"]);

    const msg = formatMissingUnitPhotosMessage(missing);
    expect(msg).toContain("ด้านหลัง");
    expect(msg).toContain("ด้านซ้าย");
    expect(msg).toContain("ด้านขวา");

    expect(missingUnitPhotoSlots("CONCESSION", make4Photos(), "QC")).toEqual([]);
    expect(formatMissingUnitPhotosMessage([])).toBeNull();
    expect(missingUnitPhotoSlots("PASS", [], "QA")).toEqual([]);
  });

  it("normalizes, deduplicates by slot, and strips invalid entries", () => {
    const raw = [
      { slot: "INVALID", uri: "data:image/jpeg;base64,AAA" },
      { slot: "FRONT", label: "", uri: "data:image/jpeg;base64,OLD" },
      { slot: "FRONT", label: "ด้านหน้า (ใหม่)", uri: "data:image/jpeg;base64,AAAA" },
      { slot: "EXTRA_1", label: "เกจแรงดัน", uri: "data:image/jpeg;base64,BBBB" },
      { slot: "BACK", label: "ด้านหลัง", uri: "   " },
    ];

    const normalized = normalizeUnitPhotos(raw);
    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toMatchObject({
      slot: "FRONT",
      label: "ด้านหน้า (ใหม่)",
      uri: "data:image/jpeg;base64,AAAA",
      bytes: 3,
    });
    expect(normalized[1]).toMatchObject({
      slot: "EXTRA_1",
      label: "เกจแรงดัน",
    });
  });

  it("formats watermark lines with Model, S/N, Angle, Inspector Name, and Timestamp", () => {
    const ts = new Date(2026, 10, 24, 15, 7);
    expect(formatWatermarkTimestamp(ts)).toBe("24/11/2026 15:07");

    const [line1, line2] = formatPhotoWatermarkLines({
      modelCode: "PP-23P",
      serialPump: "SN-2611-009",
      angleLabel: "ด้านหน้า",
      inspectorName: "สมชาย ใจดี",
      timestamp: ts,
    });

    expect(line1).toBe("TRW QA & QC System · PP-23P · S/N: SN-2611-009 · ด้านหน้า");
    expect(line2).toBe("ผู้ตรวจ: สมชาย ใจดี · 24/11/2026 15:07");
  });

  it("accurately estimates byte length from base64 data URLs", () => {
    const sample = "data:image/jpeg;base64,SGVsbG8="; // "Hello" (5 bytes)
    expect(estimateDataUrlBytes(sample)).toBe(5);
  });
});
