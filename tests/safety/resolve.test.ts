import { describe, expect, it } from "vitest";
import { PLATFORM_INVARIANTS, resolveProfile, type ParentSettings } from "@/safety";

describe("age tiers and profile resolution", () => {
  it("missing age information resolves to CHILD with basis unknown", () => {
    const p = resolveProfile();
    expect(p.ageTier).toBe("CHILD");
    expect(p.ageBasis).toBe("unknown");
    expect(p.maxContentRating).toBe("ALL_AGES");
  });

  it("unknown or missing jurisdiction resolves to DEFAULT", () => {
    expect(resolveProfile({ jurisdiction: "XX-UNKNOWN" }).jurisdiction).toBe("DEFAULT");
    expect(resolveProfile({ jurisdiction: null }).jurisdiction).toBe("DEFAULT");
  });

  it("unknown age bands resolve to CHILD", () => {
    expect(resolveProfile({ ageCategory: { band: "over_9000", verification: "verified" } }).ageTier).toBe("CHILD");
  });

  it("unverified or self-declared adults do not get adult permissions", () => {
    for (const verification of ["none", "self_declared"] as const) {
      const p = resolveProfile({ ageCategory: { band: "adult", verification } });
      expect(p.ageTier).toBe("CHILD");
      expect(p.ageBasis).toBe("unverified");
    }
    expect(resolveProfile({ ageCategory: { band: "adult", verification: "verified" } }).ageTier).toBe("ADULT");
  });

  it("CHILD defaults: no communication, no purchases, no personalised ads, private only", () => {
    const p = resolveProfile();
    expect(p.communication).toMatchObject({ presetMessages: false, freeText: "off", voice: "off", directMessages: "off", friendRequests: "off" });
    expect(p.commerce).toMatchObject({ purchases: "disabled", personalizedAds: false });
    expect(p.publishing.maxState).toBe("PRIVATE");
  });

  it("platform invariants are false for every tier", () => {
    for (const band of ["child", "young_teen", "teen", "adult"]) {
      const p = resolveProfile({ ageCategory: { band, verification: "verified" } });
      expect(p.communication.externalLinks).toBe(false);
      expect(p.communication.contactInfoSharing).toBe(false);
      expect(p.commerce.paidRandomRewards).toBe(false);
      expect(p.commerce.lootBoxes).toBe(false);
      expect(p.commerce.p2pRealMoneyTrading).toBe(false);
    }
    expect(Object.values(PLATFORM_INVARIANTS).every((v) => v === false)).toBe(true);
  });

  it("parent settings are clamped to the tier ceiling", () => {
    const wants: ParentSettings = {
      maxContentRating: "MATURE",
      communication: { freeText: "on", voice: "on", directMessages: "on", presetMessages: true, friendRequests: "open" },
      commerce: { purchases: "enabled", personalizedAds: true },
      publishing: { maxState: "PUBLIC" },
    };
    const p = resolveProfile({ parentSettings: wants }); // CHILD
    expect(p.source).toBe("parent_configured");
    expect(p.maxContentRating).toBe("ALL_AGES");
    expect(p.communication).toMatchObject({ freeText: "off", voice: "off", directMessages: "off", presetMessages: true, friendRequests: "parent_approved" });
    expect(p.commerce).toMatchObject({ purchases: "parent_approval", personalizedAds: false });
    expect(p.publishing.maxState).toBe("PRIVATE");
  });

  it("parents cannot enable platform invariants (type error and runtime)", () => {
    // @ts-expect-error lootBoxes is not a configurable setting
    const typed: ParentSettings = { commerce: { lootBoxes: true } };
    const smuggled = { commerce: { lootBoxes: true, paidRandomRewards: true }, communication: { externalLinks: true } } as unknown as ParentSettings;
    for (const s of [typed, smuggled]) {
      const p = resolveProfile({ ageCategory: { band: "adult", verification: "verified" }, parentSettings: s });
      expect(p.commerce.lootBoxes).toBe(false);
      expect(p.commerce.paidRandomRewards).toBe(false);
      expect(p.communication.externalLinks).toBe(false);
    }
  });

  it("parent settings can restrict below the default", () => {
    const p = resolveProfile({ ageCategory: { band: "teen", verification: "verified" }, parentSettings: { maxContentRating: "ALL_AGES", communication: { presetMessages: false } } });
    expect(p.maxContentRating).toBe("ALL_AGES");
    expect(p.communication.presetMessages).toBe(false);
  });
});
