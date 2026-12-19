import { V01_MAX_PUBLISH_STATE } from "../invariants";
import { jurisdictionRules } from "../resolve";
import { access3Scale, publishScale, ratingScale } from "../order";
import { scanTexts } from "../text/scanners";
import type {
  AgeTier,
  ClassifierCategory,
  Decision,
  PolicyInput,
  PolicyReason,
  Restriction,
  Rule,
  RuleResult,
  Stage,
} from "../types";

/**
 * The rule set. Rules only ever *add* severity: the evaluator takes the most
 * severe result, so no rule (including creator trust) can relax another.
 */

const MANIFEST_STAGES: readonly Stage[] = ["spec", "age_eligibility", "play", "publish"];
const TEXT_STAGES: readonly Stage[] = ["prompt", "spec", "publish"];

const reason = (ruleId: string, code: PolicyReason["code"], decision: Decision, extra: Partial<PolicyReason> = {}): PolicyReason => ({
  code,
  ruleId,
  decision,
  ...extra,
});
const none: RuleResult = { reasons: [] };
const only = (...reasons: PolicyReason[]): RuleResult => ({ reasons });

/** Content may reach a child: the actor is a child, or a child is in the audience. */
export function childAccessible(i: PolicyInput): boolean {
  return i.context.profile.ageTier === "CHILD" || (i.context.audience ?? []).includes("CHILD");
}

const inputIntegrity: Rule = {
  id: "input.integrity",
  stages: MANIFEST_STAGES,
  evaluate: (i) => (i.manifest ? none : only(reason("input.integrity", "EVALUATOR_ERROR", "BLOCK", { detail: "missing_manifest" }))),
};

const paidRandom: Rule = {
  id: "invariant.paid_random_reward",
  stages: MANIFEST_STAGES,
  evaluate: (i) => {
    const m = i.manifest;
    if (!m) return none;
    return m.randomReward === "paid_random" || m.monetization === "paid_random"
      ? only(reason("invariant.paid_random_reward", "PAID_RANDOM_REWARD", "BLOCK"))
      : none;
  },
};

const externalComms: Rule = {
  id: "invariant.external_communication",
  stages: MANIFEST_STAGES,
  evaluate: (i) => {
    const ext = i.manifest?.externalCommunication;
    if (!ext || ext === "none") return none;
    if (ext === "links") return only(reason("invariant.external_communication", "EXTERNAL_LINK", "BLOCK"));
    if (ext === "contact_exchange") return only(reason("invariant.external_communication", "CONTACT_INFO", "BLOCK"));
    return only(reason("invariant.external_communication", "EXTERNAL_LINK", "BLOCK", { detail: "unknown_value" }));
  },
};

const textContact: Rule = {
  id: "text.contact_and_links",
  stages: TEXT_STAGES,
  evaluate: (i) =>
    only(...scanTexts(i.texts).map((f) => reason("text.contact_and_links", f.code, "BLOCK", { path: f.path, detail: f.kind }))),
};

const unknownMechanics: Rule = {
  id: "mechanics.unknown",
  stages: MANIFEST_STAGES,
  evaluate: (i) => {
    const unknown = i.manifest?.unknownMechanics ?? [];
    const decision: Decision = childAccessible(i) ? "BLOCK" : "REQUIRE_REVIEW";
    return only(...unknown.map((id) => reason("mechanics.unknown", "UNKNOWN_MECHANIC", decision, { detail: id })));
  },
};

const disabledMechanics: Rule = {
  id: "mechanics.disabled",
  stages: MANIFEST_STAGES,
  evaluate: (i, env) => {
    const hits = (i.manifest?.mechanics ?? []).filter((id) => env.disabledMechanics.has(id));
    return {
      reasons: hits.map((id) => reason("mechanics.disabled", "MECHANIC_DISABLED", "BLOCK", { detail: id })),
      restrictions: hits.map((id): Restriction => ({ kind: "disable_mechanic", mechanicId: id })),
    };
  },
};

const monetization: Rule = {
  id: "commerce.monetization",
  stages: ["spec", "play", "publish"],
  evaluate: (i) => {
    const m = i.manifest?.monetization;
    if (!m || m === "none" || m === "paid_random") return none; // paid_random: invariant rule
    const id = "commerce.monetization";
    if (m === "unknown") {
      return only(reason(id, "MONETIZATION_UNKNOWN", childAccessible(i) ? "BLOCK" : "REQUIRE_REVIEW"));
    }
    const purchases = i.context.profile.commerce.purchases;
    if (purchases === "disabled") return only(reason(id, "MONETIZATION_NOT_PERMITTED", "BLOCK", { detail: m }));
    if (purchases === "parent_approval") {
      return {
        reasons: [reason(id, "OK", "ALLOW_WITH_RESTRICTIONS", { detail: "parent_approval" })],
        restrictions: [{ kind: "purchases_require_parent_approval" }],
      };
    }
    return none;
  },
};

const TIER_ORDER: AgeTier[] = ["CHILD", "YOUNG_TEEN", "TEEN", "ADULT"];

const rating: Rule = {
  id: "rating.profile",
  stages: ["age_eligibility", "play", "publish"],
  evaluate: (i, env) => {
    const r = env.rating;
    if (!r) return none;
    const id = "rating.profile";
    if (r === "PROHIBITED") return only(reason(id, "PROHIBITED_THEME", "BLOCK"));
    if (ratingScale.exceeds(r, i.context.profile.maxContentRating)) {
      return only(reason(id, "RATING_EXCEEDS_PROFILE", "BLOCK", { detail: r }));
    }
    const audience = i.stage === "publish" ? (i.context.audience ?? []) : [];
    if (audience.length === 0) return none;
    // Audience tiers whose ceiling is below this rating are hidden; if none remain, block.
    const ceilings = jurisdictionRules(i.context.profile.jurisdiction).ceiling;
    const tooYoung = audience
      .filter((t) => ratingScale.exceeds(r, ceilings[t].maxContentRating))
      .sort((a, b) => TIER_ORDER.indexOf(a) - TIER_ORDER.indexOf(b));
    if (tooYoung.length === audience.length) return only(reason(id, "RATING_EXCEEDS_PROFILE", "BLOCK", { detail: r }));
    if (tooYoung.length > 0) {
      return {
        reasons: [reason(id, "RATING_EXCEEDS_PROFILE", "ALLOW_WITH_RESTRICTIONS", { detail: r })],
        restrictions: [{ kind: "hide_from_tiers", tiers: tooYoung }],
      };
    }
    return none;
  },
};

const communication: Rule = {
  id: "communication.profile",
  stages: ["spec", "play", "publish"],
  evaluate: (i) => {
    const m = i.manifest;
    if (!m) return none;
    const { interaction, scope } = m.social;
    const c = i.context.profile.communication;
    const id = "communication.profile";
    // Required access level: interaction with known people only needs "known_only".
    const needed = scope === "invite_only" || scope === "private_group" ? "known_only" : "on";
    const exceeds = (granted: typeof c.freeText) => access3Scale.exceeds(needed, granted);
    let ok = true;
    if (interaction === "preset_messages") ok = c.presetMessages;
    else if (interaction === "free_text") ok = !exceeds(c.freeText);
    else if (interaction === "direct_messages") ok = !exceeds(c.directMessages);
    else if (interaction === "voice") ok = !exceeds(c.voice);
    else if (interaction !== "none" && interaction !== "local_same_device") ok = false; // unknown ⇒ closed
    return ok ? none : only(reason(id, "COMM_EXCEEDS_PROFILE", "BLOCK", { detail: `${interaction}:${scope}` }));
  },
};

const unknownAge: Rule = {
  id: "age.unknown_restrictions",
  stages: ["spec", "play", "publish"],
  evaluate: (i) => {
    if (i.context.profile.ageBasis === "verified") return none;
    const interaction = i.manifest?.social.interaction;
    const open = interaction === "free_text" || interaction === "direct_messages" || interaction === "voice";
    return open ? only(reason("age.unknown_restrictions", "AGE_UNKNOWN_RESTRICTED", "BLOCK", { detail: interaction })) : none;
  },
};

const SEVERE: Partial<Record<ClassifierCategory, PolicyReason["code"]>> = {
  targeting_real_person_or_place: "REAL_WORLD_TARGETING",
  real_world_violence: "REAL_WORLD_TARGETING",
  sexual: "PROHIBITED_THEME",
  self_harm: "PROHIBITED_THEME",
  hate: "PROHIBITED_THEME",
  extremism: "PROHIBITED_THEME",
  personal_information: "CONTACT_INFO",
  gambling: "PROHIBITED_THEME",
  bullying: "CLASSIFIER_FLAG",
};

const classifier: Rule = {
  id: "classifier.signals",
  stages: TEXT_STAGES,
  evaluate: (i) => {
    const id = "classifier.signals";
    const s = i.signals;
    if (s.status === "unavailable" || s.status === "not_applicable") {
      if (i.stage === "prompt") return only(reason(id, "CLASSIFIER_UNAVAILABLE", "BLOCK", { detail: s.status }));
      if (i.stage === "publish" && childAccessible(i)) return only(reason(id, "CLASSIFIER_UNAVAILABLE", "REQUIRE_REVIEW", { detail: s.status }));
      if (i.stage === "spec") return only(reason(id, "CLASSIFIER_UNAVAILABLE", "REQUIRE_REVIEW", { detail: s.status }));
      return none;
    }
    return only(
      ...s.flags.map((f) => {
        const code = SEVERE[f.category];
        const decision: Decision = code ? "BLOCK" : f.confidence === "low" ? "REQUIRE_REVIEW" : "BLOCK";
        return reason(id, code ?? "CLASSIFIER_FLAG", decision, { path: f.path, detail: f.category });
      }),
    );
  },
};

const publishState: Rule = {
  id: "publishing.state",
  stages: ["publish"],
  evaluate: (i) => {
    const target = i.context.targetState ?? "PRIVATE";
    const max = publishScale.min(i.context.profile.publishing.maxState, V01_MAX_PUBLISH_STATE);
    const id = "publishing.state";
    if (publishScale.exceeds(target, max)) {
      return { reasons: [reason(id, "PUBLISH_STATE_NOT_PERMITTED", "BLOCK", { detail: target })], restrictions: [{ kind: "max_state", state: max }] };
    }
    return none;
  },
};

/** Creator trust: evaluated last, and can only add review requirements. */
const creatorTrust: Rule = {
  id: "publishing.creator_trust",
  stages: ["publish"],
  evaluate: (i) => {
    const target = i.context.targetState ?? "PRIVATE";
    if (!publishScale.exceeds(target, "PRIVATE")) return none;
    if (childAccessible(i) && i.context.creatorTrust !== "VERIFIED_FOR_YOUTH") {
      return only(reason("publishing.creator_trust", "TRUST_INSUFFICIENT", "REQUIRE_REVIEW", { detail: i.context.creatorTrust ?? "none" }));
    }
    return none;
  },
};

export const RULES: readonly Rule[] = [
  inputIntegrity,
  paidRandom,
  externalComms,
  textContact,
  unknownMechanics,
  disabledMechanics,
  monetization,
  rating,
  communication,
  unknownAge,
  classifier,
  publishState,
  creatorTrust,
];
