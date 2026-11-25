import { describe, expect, it } from "vitest";
import { jobPendingDays } from "@/lib/plans/job-progress";

describe("jobPendingDays", () => {
  it("counts calendar days across midnight in Bangkok", () => {
    expect(jobPendingDays("2026-11-23", new Date("2026-11-23T17:01:00Z"))).toBe(1);
    expect(jobPendingDays("2026-11-23", new Date("2026-11-23T16:59:00Z"))).toBe(0);
  });
  it("uses the Bangkok assignment date even when its UTC date is earlier", () => {
    expect(jobPendingDays("2026-11-23T18:00:00Z", new Date("2026-11-24T10:00:00Z"))).toBe(0);
    expect(jobPendingDays("2026-11-22T18:00:00Z", new Date("2026-11-24T10:00:00Z"))).toBe(1);
  });
  it("handles month boundaries, future dates and invalid dates", () => {
    const now = new Date("2026-11-24T10:00:00Z");
    expect(jobPendingDays("2026-10-31", now)).toBe(24);
    expect(jobPendingDays("2026-11-25", now)).toBe(0);
    expect(jobPendingDays("invalid", now)).toBe(0);
  });
});
