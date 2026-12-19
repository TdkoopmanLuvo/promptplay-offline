import { describe, expect, it } from "vitest";
import { liveLink, points, startIndex, stepIndex } from "@/ui/speellijst-live";

describe("De Speellijst LIVE helpers", () => {
  it("shows a short link without https and slashes at the end", () => {
    expect(liveLink("https://play.getluvo.nl/", "abcdefghijkl")).toBe("play.getluvo.nl/fan/abcdefghijkl");
    expect(liveLink("play.getluvo.nl", "x1")).toBe("play.getluvo.nl/fan/x1");
  });
  it("steps through the top and wraps around", () => {
    expect(stepIndex(0, 1, 5)).toBe(1);
    expect(stepIndex(4, 1, 5)).toBe(0);
    expect(stepIndex(0, -1, 5)).toBe(4);
    expect(stepIndex(3, 1, 0)).toBe(0);
  });
  it("starts with ?game= when it is in the top, else with number 1", () => {
    expect(startIndex(["a", "b", "c"], "c")).toBe(2);
    expect(startIndex(["a", "b"], "zz")).toBe(0);
    expect(startIndex(["a"], null)).toBe(0);
  });
  it("formats points the Dutch way", () => {
    expect(points(12345)).toBe("12.345");
    expect(points(-3)).toBe("0");
  });
});
