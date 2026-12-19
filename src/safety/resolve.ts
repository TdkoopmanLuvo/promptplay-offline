import { DEFAULT_JURISDICTION } from "./jurisdictions/default";
import { PLATFORM_INVARIANTS } from "./invariants";
import { access3Scale, friendScale, publishScale, purchaseScale, ratingScale } from "./order";
import type {
  AccountAgeCategory,
  ConfigurableSettings,
  JurisdictionCode,
  JurisdictionRules,
  ParentSettings,
  SafetyProfile,
} from "./types";

const JURISDICTIONS: Record<string, JurisdictionRules> = { DEFAULT: DEFAULT_JURISDICTION };

/** Unknown or missing jurisdiction ⇒ the conservative DEFAULT rules. */
export function jurisdictionRules(code: JurisdictionCode | null | undefined): JurisdictionRules {
  return (code && JURISDICTIONS[code]) || DEFAULT_JURISDICTION;
}

function clamp(want: ConfigurableSettings, ceil: ConfigurableSettings): ConfigurableSettings {
  const c = want.communication;
  const cc = ceil.communication;
  const spendingLimit = want.commerce.spendingLimit ?? ceil.commerce.spendingLimit;
  return {
    maxContentRating: ratingScale.min(want.maxContentRating, ceil.maxContentRating),
    communication: {
      presetMessages: c.presetMessages === true && cc.presetMessages,
      freeText: access3Scale.min(c.freeText, cc.freeText),
      voice: access3Scale.min(c.voice, cc.voice),
      directMessages: access3Scale.min(c.directMessages, cc.directMessages),
      friendRequests: friendScale.min(c.friendRequests, cc.friendRequests),
    },
    commerce: {
      purchases: purchaseScale.min(want.commerce.purchases, ceil.commerce.purchases),
      spendingLimit,
      personalizedAds: want.commerce.personalizedAds === true && ceil.commerce.personalizedAds,
    },
    publishing: {
      maxState: publishScale.min(want.publishing.maxState, ceil.publishing.maxState),
      requireReviewForPublic: want.publishing.requireReviewForPublic || ceil.publishing.requireReviewForPublic,
    },
  };
}

export interface ResolveInput {
  jurisdiction?: JurisdictionCode | null;
  ageCategory?: AccountAgeCategory;
  parentSettings?: ParentSettings | null;
}

/**
 * Resolve the effective SafetyProfile:
 * platform invariants ∧ jurisdiction ceiling ∧ (tier default | parent settings).
 * Every step can only restrict; missing information resolves to the most
 * restrictive state.
 */
export function resolveProfile(input: ResolveInput = {}): SafetyProfile {
  const rules = jurisdictionRules(input.jurisdiction);
  const { tier, basis } = rules.resolveTier(input.ageCategory ?? null);
  const base = rules.defaults[tier];
  const p = input.parentSettings;
  const wanted: ConfigurableSettings = p
    ? {
        maxContentRating: p.maxContentRating ?? base.maxContentRating,
        communication: { ...base.communication, ...pick(p.communication, base.communication) },
        commerce: { ...base.commerce, ...pick(p.commerce, base.commerce) },
        publishing: { ...base.publishing, ...pick(p.publishing, base.publishing) },
      }
    : base;
  const eff = clamp(wanted, rules.ceiling[tier]);
  return {
    ageTier: tier,
    ageBasis: basis,
    jurisdiction: rules.code,
    jurisdictionVersion: rules.version,
    maxContentRating: eff.maxContentRating,
    communication: {
      ...eff.communication,
      externalLinks: PLATFORM_INVARIANTS.externalLinks,
      contactInfoSharing: PLATFORM_INVARIANTS.contactInfoSharing,
    },
    commerce: {
      ...eff.commerce,
      paidRandomRewards: PLATFORM_INVARIANTS.paidRandomRewards,
      lootBoxes: PLATFORM_INVARIANTS.lootBoxes,
      p2pRealMoneyTrading: PLATFORM_INVARIANTS.p2pRealMoneyTrading,
    },
    publishing: eff.publishing,
    source: p ? "parent_configured" : "tier_default",
  };
}

/** Copy only keys that exist in the template (drops invariants or unknown keys smuggled in). */
function pick<T extends object>(src: Partial<T> | undefined, template: T): Partial<T> {
  if (!src) return {};
  const out: Partial<T> = {};
  for (const k of Object.keys(template) as (keyof T)[]) {
    if (k in src && src[k] !== undefined) out[k] = src[k];
  }
  return out;
}
