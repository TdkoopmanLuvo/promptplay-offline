import { describe, expect, it } from "vitest";
import { PREVIEW_NOTE, PREVIEW_SEC, previewLeft } from "@/music/preview";

describe("online DJ preview", () => {
  it("plays 30 seconds from wherever playback starts; the download holds the whole mix", () => {
    expect(PREVIEW_SEC).toBe(30);
    expect(previewLeft(0, 0)).toBe(30);
    expect(previewLeft(60, 75)).toBe(15);
    expect(previewLeft(60, 95)).toBe(0);
    expect(previewLeft(60, 50)).toBe(30);
    expect(PREVIEW_NOTE).toMatch(/Download/);
  });
});
