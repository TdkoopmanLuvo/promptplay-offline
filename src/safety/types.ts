import type { MechanicSafety } from "@/mechanics/catalog";

/**
 * Safety policy types. See docs/SAFETY.md.
 *
 * Literal `false` fields are platform invariants: no configuration, parent
 * setting or jurisdiction can turn them on.
 */

// ── Age ───────────────────────────────────────────────────────────────────

export const AGE_TIERS = ["CHILD", "YOUNG_TEEN", "TEEN", "ADULT"] as const;
export type AgeTier = (typeof AGE_TIERS)[number];

export type AgeVerification = "none" | "self_declared" | "parent_attested" | "verified";

/** A jurisdiction-defined, verified age category. Never a date of birth. */
export type AccountAgeCategory = { band: string; verification: AgeVerification } | null;

export type JurisdictionCode = string;

/** How the tier was established; `unknown` means no age information at all. */
export type AgeBasis = "verified" | "unverified" | "unknown";

// ── Content ───────────────────────────────────────────────────────────────

export const CONTENT_RATINGS = ["ALL_AGES", "MILD", "MODERATE", "MATURE", "PROHIBITED"] as const;
/** PROHIBITED is never playable by anyone. */
export type ContentRating = (typeof CONTENT_RATINGS)[number];

// ── Policies ──────────────────────────────────────────────────────────────

export type Access3 = "off" | "known_only" | "on";
export type FriendRequests = "off" | "parent_approved" | "invite_code" | "open";
export type Purchases = "disabled" | "parent_approval" | "enabled";

export interface CommunicationPolicy {
  presetMessages: boolean;
  freeText: Access3;
  voice: Access3;
  directMessages: Access3;
  friendRequests: FriendRequests;
  externalLinks: false; // platform invariant
  contactInfoSharing: false; // platform invariant
}

export interface Money {
  currency: string;
  amountMinor: number;
  period: "day" | "week" | "month";
}

export interface CommercePolicy {
  purchases: Purchases;
  spendingLimit: Money | null;
  personalizedAds: boolean;
  paidRandomRewards: false; // platform invariant
  lootBoxes: false; // platform invariant
  p2pRealMoneyTrading: false; // platform invariant
}

export const PUBLISH_STATES = [
  "DRAFT",
  "PRIVATE",
  "UNLISTED",
  "PUBLIC_REVIEW_PENDING",
  "PUBLIC",
  "RESTRICTED",
  "BLOCKED",
] as const;
export type PublishState = (typeof PUBLISH_STATES)[number];

/** States a creator can request, in increasing order of exposure. */
export const CREATOR_PUBLISH_ORDER = ["DRAFT", "PRIVATE", "UNLISTED", "PUBLIC_REVIEW_PENDING", "PUBLIC"] as const;
export type CreatorPublishState = (typeof CREATOR_PUBLISH_ORDER)[number];

export interface PublishingPolicy {
  maxState: CreatorPublishState;
  requireReviewForPublic: boolean;
}

export interface SafetyProfile {
  ageTier: AgeTier;
  ageBasis: AgeBasis;
  jurisdiction: JurisdictionCode;
  jurisdictionVersion: string;
  maxContentRating: ContentRating;
  communication: CommunicationPolicy;
  commerce: CommercePolicy;
  publishing: PublishingPolicy;
  source: "tier_default" | "parent_configured";
}

/** The configurable part of a profile: what a ceiling bounds and a parent may set. */
export interface ConfigurableSettings {
  maxContentRating: ContentRating;
  communication: Omit<CommunicationPolicy, "externalLinks" | "contactInfoSharing">;
  commerce: Omit<CommercePolicy, "paidRandomRewards" | "lootBoxes" | "p2pRealMoneyTrading">;
  publishing: PublishingPolicy;
}

export type SafetyCeiling = ConfigurableSettings;

/** Parent settings may only set configurable fields; they are clamped to the ceiling. */
export interface ParentSettings {
  maxContentRating?: ContentRating;
  communication?: Partial<ConfigurableSettings["communication"]>;
  commerce?: Partial<ConfigurableSettings["commerce"]>;
  publishing?: Partial<PublishingPolicy>;
}

export interface JurisdictionRules {
  code: JurisdictionCode;
  version: string;
  /** Unknown / unverified ⇒ most restrictive tier. */
  resolveTier(category: AccountAgeCategory): { tier: AgeTier; basis: AgeBasis };
  ceiling: Record<AgeTier, SafetyCeiling>;
  defaults: Record<AgeTier, ConfigurableSettings>;
}

// ── Creators ──────────────────────────────────────────────────────────────

export const CREATOR_TRUST = ["NEW", "ESTABLISHED", "VERIFIED", "VERIFIED_FOR_YOUTH"] as const;
export type CreatorTrust = (typeof CREATOR_TRUST)[number];

// ── Manifest ──────────────────────────────────────────────────────────────

/** Derived from the mechanic catalog — never authored by the AI. */
export interface SafetyManifest {
  mechanics: readonly string[];
  unknownMechanics: readonly string[];
  maxViolence: MechanicSafety["violence"];
  contentCategories: readonly MechanicSafety["contentCategory"][];
  social: MechanicSafety["social"];
  monetization: MechanicSafety["monetization"];
  randomReward: MechanicSafety["randomReward"];
  userGeneratedText: MechanicSafety["userGeneratedText"];
  externalCommunication: MechanicSafety["externalCommunication"];
}

// ── Classifier signals (Milestone 3 produces these; here they are inputs) ──

export type ClassifierCategory =
  | "real_world_violence"
  | "targeting_real_person_or_place"
  | "sexual"
  | "self_harm"
  | "hate"
  | "extremism"
  | "personal_information"
  | "bullying"
  | "gambling"
  | "other";

export interface ClassifierFlag {
  category: ClassifierCategory;
  confidence: "low" | "medium" | "high";
  path?: string;
}

export type ClassifierSignals =
  | { status: "ok"; flags: readonly ClassifierFlag[] }
  | { status: "unavailable" }
  | { status: "not_applicable" };

// ── Decisions ─────────────────────────────────────────────────────────────

export const DECISIONS = ["ALLOW", "ALLOW_WITH_RESTRICTIONS", "REQUIRE_REVIEW", "BLOCK"] as const;
/** Ordered by severity; the most severe rule result wins. */
export type Decision = (typeof DECISIONS)[number];

export type Stage = "prompt" | "spec" | "age_eligibility" | "play" | "publish";

export type ReasonCode =
  | "OK"
  | "CONTACT_INFO"
  | "EXTERNAL_LINK"
  | "TEXT_OBFUSCATION"
  | "REAL_WORLD_TARGETING"
  | "PROHIBITED_THEME"
  | "PAID_RANDOM_REWARD"
  | "MONETIZATION_UNKNOWN"
  | "MONETIZATION_NOT_PERMITTED"
  | "UNKNOWN_MECHANIC"
  | "MECHANIC_DISABLED"
  | "RATING_EXCEEDS_PROFILE"
  | "COMM_EXCEEDS_PROFILE"
  | "AGE_UNKNOWN_RESTRICTED"
  | "CLASSIFIER_FLAG"
  | "CLASSIFIER_UNAVAILABLE"
  | "EVALUATOR_ERROR"
  | "TRUST_INSUFFICIENT"
  | "PUBLISH_STATE_NOT_PERMITTED";

/** Machine-readable. Never contains raw user text. */
export interface PolicyReason {
  code: ReasonCode;
  ruleId: string;
  decision: Decision;
  path?: string;
  /** Short machine token (e.g. "email", "url"); never user content. */
  detail?: string;
}

export type Restriction =
  | { kind: "hide_from_tiers"; tiers: AgeTier[] }
  | { kind: "max_state"; state: CreatorPublishState }
  | { kind: "disable_mechanic"; mechanicId: string }
  | { kind: "purchases_require_parent_approval" };

export interface PolicyDecision {
  decision: Decision;
  reasons: PolicyReason[]; // always ≥ 1
  restrictions: Restriction[];
  rating?: ContentRating;
  policyVersion: string;
  stage: Stage;
  subjectHash: string;
  evaluatedAt: string;
}

export interface PolicyContext {
  profile: SafetyProfile;
  /** Intended audience tiers (publishing). */
  audience?: AgeTier[];
  creatorTrust?: CreatorTrust;
  targetState?: CreatorPublishState;
}

export interface PolicyInput {
  stage: Stage;
  manifest?: SafetyManifest;
  texts: { path: string; value: string }[];
  signals: ClassifierSignals;
  context: PolicyContext;
}

export interface RuleResult {
  reasons: PolicyReason[];
  restrictions?: Restriction[];
}

export interface Rule {
  id: string;
  stages: readonly Stage[];
  evaluate(input: PolicyInput, env: RuleEnv): RuleResult;
}

/** Read-only environment shared by rules (kill switch, derived rating). */
export interface RuleEnv {
  disabledMechanics: ReadonlySet<string>;
  rating: ContentRating | undefined;
}

export interface SafetyPolicy {
  version: string;
  evaluate(input: PolicyInput): PolicyDecision;
}
