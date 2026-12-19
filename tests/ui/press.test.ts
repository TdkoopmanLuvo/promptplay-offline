import { describe, expect, it } from "vitest";
import { PRESS } from "@/ui/press";

describe("in het nieuws", () => {
  it("links only to https articles, with outlet, headline and date", () => {
    expect(PRESS.length).toBeGreaterThan(0);
    for (const p of PRESS) {
      expect(p.url.startsWith("https://")).toBe(true);
      expect(p.outlet && p.title && p.date).toBeTruthy();
    }
  });
});
