import { V01_MAX_PUBLISH_STATE } from "../invariants";
import type { AgeTier, ConfigurableSettings, JurisdictionRules } from "../types";

/**
 * Conservative DEFAULT jurisdiction, used whenever the jurisdiction is missing
 * or unknown. It deliberately contains no legal age thresholds: it maps
 * jurisdiction-neutral age *bands* to tiers, and treats anything unverified as
 * CHILD. Real jurisdiction tables require legal review before launch.
 */

const BAND_TO_TIER: Record<string, AgeTier> = {
  child: "CHILD",
  young_teen: "YOUNG_TEEN",
  teen: "TEEN",
  adult: "ADULT",
};

const closed = {
  presetMessages: false,
  freeText: "off",
  voice: "off",
  directMessages: "off",
  friendRequests: "off",
} as const;

const noCommerce = { purchases: "disabled", spendingLimit: null, personalizedAds: false } as const;
const privateOnly = { maxState: V01_MAX_PUBLISH_STATE, requireReviewForPublic: true } as const;

/** Upper bounds per tier. Parent settings are clamped to these. */
const ceiling: Record<AgeTier, ConfigurableSettings> = {
  CHILD: {
    maxContentRating: "ALL_AGES",
    communication: { ...closed, presetMessages: true, friendRequests: "parent_approved" },
    commerce: { purchases: "parent_approval", spendingLimit: null, personalizedAds: false },
    publishing: privateOnly,
  },
  YOUNG_TEEN: {
    maxContentRating: "MILD",
    communication: { ...closed, presetMessages: true, freeText: "known_only", friendRequests: "invite_code" },
    commerce: { purchases: "parent_approval", spendingLimit: null, personalizedAds: false },
    publishing: privateOnly,
  },
  TEEN: {
    maxContentRating: "MODERATE",
    communication: { presetMessages: true, freeText: "known_only", voice: "known_only", directMessages: "known_only", friendRequests: "invite_code" },
    commerce: { purchases: "parent_approval", spendingLimit: null, personalizedAds: false },
    publishing: privateOnly,
  },
  ADULT: {
    maxContentRating: "MATURE",
    communication: { presetMessages: true, freeText: "on", voice: "on", directMessages: "on", friendRequests: "open" },
    commerce: { purchases: "enabled", spendingLimit: null, personalizedAds: true },
    publishing: privateOnly,
  },
};

/** Restrictive defaults per tier (always within the ceiling). */
const defaults: Record<AgeTier, ConfigurableSettings> = {
  CHILD: { maxContentRating: "ALL_AGES", communication: closed, commerce: noCommerce, publishing: privateOnly },
  YOUNG_TEEN: { maxContentRating: "MILD", communication: { ...closed, presetMessages: true }, commerce: noCommerce, publishing: privateOnly },
  TEEN: { maxContentRating: "MODERATE", communication: { ...closed, presetMessages: true }, commerce: noCommerce, publishing: privateOnly },
  ADULT: {
    maxContentRating: "MATURE",
    communication: { presetMessages: true, freeText: "on", voice: "off", directMessages: "off", friendRequests: "invite_code" },
    commerce: { purchases: "disabled", spendingLimit: null, personalizedAds: false },
    publishing: privateOnly,
  },
};

export const DEFAULT_JURISDICTION: JurisdictionRules = {
  code: "DEFAULT",
  version: "default-2026-10-03.1",
  resolveTier(category) {
    if (!category) return { tier: "CHILD", basis: "unknown" };
    const tier = BAND_TO_TIER[category.band];
    if (!tier) return { tier: "CHILD", basis: "unknown" };
    // Only verified or parent-attested categories unlock tiers above CHILD.
    if (category.verification === "verified" || category.verification === "parent_attested") {
      return { tier, basis: "verified" };
    }
    return { tier: "CHILD", basis: "unverified" };
  },
  ceiling,
  defaults,
};
