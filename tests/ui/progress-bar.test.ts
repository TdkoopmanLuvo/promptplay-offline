import { describe, expect, it } from "vitest";
import { progressPercent } from "@/ui/Studio";

describe("progressPercent", () => {
  it("stays inside each stage's band and only reaches 100 when done", () => {
    expect(progressPercent("checking_request", 0)).toBe(2);
    const early = progressPercent("generating", 10);
    const late = progressPercent("generating", 240);
    expect(early).toBeGreaterThanOrEqual(12);
    expect(late).toBeGreaterThan(early);
    expect(late).toBeLessThan(72);
    expect(progressPercent("testing", 600)).toBeLessThan(100);
    expect(progressPercent("done", 5)).toBe(100);
  });

  it("starts a repair round a little further on", () => {
    expect(progressPercent("generating", 0, 2)).toBeGreaterThan(progressPercent("generating", 0, 1));
  });
});
