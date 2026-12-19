import { describe, expect, it } from "vitest";
import { brandPalette, isBrandColor, mix } from "@/ui/brand";
import { PALETTES } from "@/render/themes";

describe("brand colour", () => {
  it("accepts only #rrggbb", () => {
    expect(isBrandColor("#a1b2c3")).toBe(true);
    expect(isBrandColor("#abc")).toBe(false);
    expect(isBrandColor("red")).toBe(false);
  });
  it("mixes colours", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#ff0000", "#ff0000", 0.3)).toBe("#ff0000");
  });
  it("tints floor and background but keeps players, coins and hazards", () => {
    const base = PALETTES.neon;
    const p = brandPalette(base, "#ff3366");
    expect(p.tile).not.toBe(base.tile);
    expect(p.background).not.toBe(base.background);
    expect(p.players).toEqual(base.players);
    expect(p.coin).toBe(base.coin);
    expect(p.hazard).toBe(base.hazard);
    expect(brandPalette(base, "nope")).toBe(base);
  });
});
