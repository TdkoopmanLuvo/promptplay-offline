import { ratingScale } from "./order";
import type { ContentRating, SafetyManifest } from "./types";

const BY_VIOLENCE: Record<SafetyManifest["maxViolence"], ContentRating> = {
  none: "ALL_AGES",
  peril: "ALL_AGES",
  // Abstract combat (DEFAULT jurisdiction; approved 2026-10-04): abstract targets only,
  // never players or people; defeat = disappearing; no weapon types. Anything more
  // concrete is MILD+. Revisit before adding humanoid enemies, realistic weapons,
  // injury, gore, PvP or more realistic violence (see docs/SAFETY.md).
  abstract: "ALL_AGES",
  cartoon: "MILD",
  fantasy: "MODERATE",
  realistic: "MATURE",
};

const BY_CATEGORY: Record<SafetyManifest["contentCategories"][number], ContentRating> = {
  abstract: "ALL_AGES",
  cartoon_peril: "ALL_AGES",
  abstract_combat: "ALL_AGES",
  cartoon_combat: "MILD",
  fantasy_combat: "MODERATE",
  horror: "MODERATE",
  realistic_violence: "MATURE",
};

/** Content rating derived structurally from the manifest. Unknown mechanics never lower it. */
export function rateManifest(m: SafetyManifest): ContentRating {
  let r: ContentRating = BY_VIOLENCE[m.maxViolence] ?? "MATURE";
  for (const c of m.contentCategories) r = ratingScale.max(r, BY_CATEGORY[c] ?? "MATURE");
  return r;
}
