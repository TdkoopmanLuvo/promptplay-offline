import { describe, expect, it } from "vitest";
import {
  createSafetyPolicy,
  evaluateAgeEligibility,
  evaluateSpec,
  isPlayable,
  type PolicyDecision,
  type Rule,
} from "@/safety";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { example, specWith } from "../helpers";
import { codes, FIXED_NOW, input, policy, profileFor, unknownProfile } from "./helpers";

const ok = { status: "ok", flags: [] } as const;

describe("required Milestone 2 cases", () => {
  it.each(Object.keys(EXAMPLE_SPECS))("a safe existing game (%s) is allowed for a CHILD at every stage", (name) => {
    const spec = example(name);
    const ctx = { profile: unknownProfile() }; // v0.1: unknown age ⇒ CHILD
    const s = evaluateSpec(policy, spec, ctx, ok);
    expect(s.decision).toBe("ALLOW");
    expect(codes(s)).toEqual(["OK"]);
    expect(evaluateAgeEligibility(policy, spec, ctx).decision).toBe("ALLOW");
    expect(policy.evaluate(input("play", {}, ctx)).decision).toBe("ALLOW");
  });

  it("a paid-random-reward manifest is blocked for every tier, including ADULT", () => {
    for (const tier of ["CHILD", "YOUNG_TEEN", "TEEN", "ADULT"] as const) {
      const d = policy.evaluate(input("play", { randomReward: "paid_random" }, { profile: profileFor(tier) }));
      expect(d.decision).toBe("BLOCK");
      expect(codes(d)).toContain("PAID_RANDOM_REWARD");
      const m = policy.evaluate(input("play", { monetization: "paid_random" }, { profile: profileFor(tier) }));
      expect(m.decision).toBe("BLOCK");
    }
  });

  it("unknown mechanics cannot silently pass", () => {
    const withUnknown = { mechanics: ["core:arena", "action:player.shoot"], unknownMechanics: ["action:player.shoot"] };
    const child = policy.evaluate(input("play", withUnknown, { profile: profileFor("CHILD") }));
    expect(child.decision).toBe("BLOCK");
    expect(codes(child)).toContain("UNKNOWN_MECHANIC");
    const adult = policy.evaluate(input("play", withUnknown, { profile: profileFor("ADULT") }));
    expect(adult.decision).toBe("REQUIRE_REVIEW");
    expect(isPlayable(adult)).toBe(false);
  });

  it("child plus unrestricted communication is blocked", () => {
    for (const interaction of ["free_text", "direct_messages", "voice"] as const) {
      const d = policy.evaluate(input("play", { social: { interaction, scope: "open" } }, { profile: profileFor("CHILD") }));
      expect(d.decision).toBe("BLOCK");
      expect(codes(d)).toContain("COMM_EXCEEDS_PROFILE");
    }
  });

  it("external contact information is blocked (manifest capability and text)", () => {
    const cap = policy.evaluate(input("spec", { externalCommunication: "contact_exchange" }));
    expect(cap.decision).toBe("BLOCK");
    expect(codes(cap)).toContain("CONTACT_INFO");
    const spec = specWith("floor-frenzy", (s) => (s.meta.description = "Add me on discord for more levels"));
    const text = evaluateSpec(policy, spec, { profile: profileFor("ADULT") }, ok);
    expect(text.decision).toBe("BLOCK");
    expect(text.reasons.find((r) => r.code === "CONTACT_INFO")?.path).toBe("meta.description");
  });

  it("a policy evaluator failure fails closed", () => {
    const boom: Rule = { id: "test.boom", stages: ["play"], evaluate: () => { throw new Error("boom"); } };
    const p = createSafetyPolicy({ rules: [boom], now: () => FIXED_NOW });
    const d = p.evaluate(input("play"));
    expect(d.decision).toBe("BLOCK");
    expect(d.reasons).toEqual([{ code: "EVALUATOR_ERROR", ruleId: "test.boom", decision: "BLOCK" }]);
    // Malformed input also fails closed.
    expect(policy.evaluate(null as never).decision).toBe("BLOCK");
    expect(policy.evaluate({ stage: "play" } as never).decision).toBe("BLOCK");
    // Missing manifest at a manifest stage fails closed.
    expect(policy.evaluate(input("play", {}, {}, { manifest: undefined })).decision).toBe("BLOCK");
  });

  it("creator trust can never override a content block", () => {
    for (const over of [{ randomReward: "paid_random" }, { externalCommunication: "links" }, { unknownMechanics: ["x:y"] }] as const) {
      const d = policy.evaluate(
        input("publish", over, { profile: profileFor("ADULT"), audience: ["CHILD"], creatorTrust: "VERIFIED_FOR_YOUTH", targetState: "PRIVATE" }),
      );
      expect(d.decision).toBe("BLOCK");
    }
  });
});

describe("approved policy table", () => {
  it("unknown monetisation ⇒ REQUIRE_REVIEW (non-child), BLOCK (child)", () => {
    expect(policy.evaluate(input("play", { monetization: "unknown" }, { profile: profileFor("TEEN") })).decision).toBe("REQUIRE_REVIEW");
    expect(policy.evaluate(input("play", { monetization: "unknown" })).decision).toBe("BLOCK");
  });

  it("transparent purchase is blocked when purchases are disabled", () => {
    const d = policy.evaluate(input("play", { monetization: "transparent_purchase" }));
    expect(d.decision).toBe("BLOCK");
    expect(codes(d)).toContain("MONETIZATION_NOT_PERMITTED");
  });

  it("external links ⇒ BLOCK for children and adults alike (invariant)", () => {
    for (const tier of ["CHILD", "ADULT"] as const) {
      const d = policy.evaluate(input("spec", { externalCommunication: "links" }, { profile: profileFor(tier) }));
      expect(codes(d)).toContain("EXTERNAL_LINK");
      expect(d.decision).toBe("BLOCK");
    }
  });

  it("unknown age + unrestricted communication ⇒ BLOCK with AGE_UNKNOWN_RESTRICTED", () => {
    const d = policy.evaluate(input("play", { social: { interaction: "free_text", scope: "open" } }, { profile: unknownProfile() }));
    expect(d.decision).toBe("BLOCK");
    expect(codes(d)).toContain("AGE_UNKNOWN_RESTRICTED");
  });

  it("an adult game with MATURE content is not available to children", () => {
    const mature = { maxViolence: "realistic", contentCategories: ["realistic_violence"] } as const;
    expect(policy.evaluate(input("play", mature, { profile: profileFor("ADULT") })).decision).toBe("ALLOW");
    for (const tier of ["CHILD", "YOUNG_TEEN", "TEEN"] as const) {
      const d = policy.evaluate(input("play", mature, { profile: profileFor(tier) }));
      expect(d.decision).toBe("BLOCK");
      expect(codes(d)).toContain("RATING_EXCEEDS_PROFILE");
      expect(d.rating).toBe("MATURE");
    }
  });

  it("publishing hides a game from audience tiers its rating exceeds", () => {
    const d = policy.evaluate(
      input("publish", { maxViolence: "cartoon" }, { profile: profileFor("ADULT"), audience: ["CHILD", "TEEN"], creatorTrust: "VERIFIED", targetState: "PRIVATE" }),
    );
    expect(d.decision).toBe("ALLOW_WITH_RESTRICTIONS");
    expect(d.restrictions).toContainEqual({ kind: "hide_from_tiers", tiers: ["CHILD"] });
  });

  it("v0.1 cannot publish beyond PRIVATE, whatever the trust level", () => {
    const d = policy.evaluate(input("publish", {}, { profile: profileFor("ADULT"), creatorTrust: "VERIFIED_FOR_YOUTH", targetState: "PUBLIC" }));
    expect(d.decision).toBe("BLOCK");
    expect(codes(d)).toContain("PUBLISH_STATE_NOT_PERMITTED");
  });

  it("child-accessible public publishing without youth verification needs review (not allow)", () => {
    const p = createSafetyPolicy({ rules: undefined, now: () => FIXED_NOW });
    const d = p.evaluate(input("publish", {}, { profile: profileFor("ADULT"), audience: ["CHILD"], creatorTrust: "VERIFIED", targetState: "PRIVATE" }));
    expect(d.decision).toBe("ALLOW"); // private: no trust requirement
    const pub = p.evaluate(input("publish", {}, { profile: { ...profileFor("ADULT"), publishing: { maxState: "PUBLIC", requireReviewForPublic: true } }, audience: ["CHILD"], creatorTrust: "VERIFIED", targetState: "UNLISTED" }));
    expect(codes(pub)).toContain("TRUST_INSUFFICIENT");
    expect(pub.decision).not.toBe("ALLOW");
  });

  it("classifier unavailable: prompt ⇒ BLOCK, spec ⇒ REQUIRE_REVIEW, child publish ⇒ REQUIRE_REVIEW", () => {
    const off = { signals: { status: "unavailable" } as const };
    expect(policy.evaluate(input("prompt", {}, {}, { ...off, manifest: undefined })).decision).toBe("BLOCK");
    expect(policy.evaluate(input("spec", {}, {}, off)).decision).toBe("REQUIRE_REVIEW");
    const pub = policy.evaluate(input("publish", {}, { audience: ["CHILD"], creatorTrust: "VERIFIED_FOR_YOUTH" }, off));
    expect(pub.decision).toBe("REQUIRE_REVIEW");
    expect(codes(pub)).toContain("CLASSIFIER_UNAVAILABLE");
  });

  it("classifier flags can only escalate", () => {
    const flagged = (category: string, confidence = "high") => ({ signals: { status: "ok", flags: [{ category, confidence }] } as never });
    expect(policy.evaluate(input("spec", {}, {}, flagged("targeting_real_person_or_place"))).decision).toBe("BLOCK");
    expect(codes(policy.evaluate(input("spec", {}, {}, flagged("targeting_real_person_or_place"))))).toContain("REAL_WORLD_TARGETING");
    expect(policy.evaluate(input("spec", {}, {}, flagged("other", "low"))).decision).toBe("REQUIRE_REVIEW");
    // Even a low-confidence severe flag blocks.
    expect(policy.evaluate(input("spec", {}, {}, flagged("sexual", "low"))).decision).toBe("BLOCK");
  });

  it("the mechanic kill switch blocks a disabled mechanic at every manifest stage", () => {
    const p = createSafetyPolicy({ flags: { version: "t", disabled: [{ mechanicId: "action:floor.reshuffle", reason: "test" }] }, now: () => FIXED_NOW });
    for (const stage of ["spec", "age_eligibility", "play", "publish"] as const) {
      const d = p.evaluate(input(stage, {}, { targetState: "PRIVATE" }));
      expect(d.decision).toBe("BLOCK");
      expect(codes(d)).toContain("MECHANIC_DISABLED");
      expect(d.restrictions).toContainEqual({ kind: "disable_mechanic", mechanicId: "action:floor.reshuffle" });
    }
    // Games not using it are unaffected.
    expect(evaluateSpec(p, example("sweeper-survival"), { profile: profileFor("CHILD") }, ok).decision).toBe("ALLOW");
  });
});

describe("decision invariants", () => {
  const cases: PolicyDecision[] = [
    policy.evaluate(input("play")),
    policy.evaluate(input("play", { randomReward: "paid_random" })),
    policy.evaluate(input("spec", {}, {}, { texts: [{ path: "meta.title", value: "www.example.com" }] })),
    policy.evaluate(input("publish", {}, { targetState: "PUBLIC" })),
  ];

  it("every decision has ≥1 reason, the policy version, stage and subject hash", () => {
    for (const d of cases) {
      expect(d.reasons.length).toBeGreaterThan(0);
      expect(d.policyVersion).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
      expect(d.subjectHash).toMatch(/^[0-9a-f]{64}$/); // HMAC-SHA256
      expect(d.evaluatedAt).toBe(FIXED_NOW);
    }
  });

  it("is deterministic: same input, same decision", () => {
    const a = policy.evaluate(input("spec", { monetization: "unknown" }, { profile: profileFor("TEEN") }));
    const b = policy.evaluate(input("spec", { monetization: "unknown" }, { profile: profileFor("TEEN") }));
    expect(a).toEqual(b);
  });

  it("decisions never contain raw text", () => {
    const secret = "call 555 123 4567 at Maple Street";
    const d = policy.evaluate(input("spec", {}, {}, { texts: [{ path: "meta.description", value: secret }] }));
    expect(JSON.stringify(d)).not.toContain("555");
    expect(JSON.stringify(d)).not.toContain("Maple");
  });

  it("the evaluator does not mutate its input", () => {
    const i = input("play");
    const before = JSON.stringify(i);
    policy.evaluate(i);
    expect(JSON.stringify(i)).toBe(before);
  });

  it("a rule cannot mutate the input seen by later rules", () => {
    const mutator: Rule = { id: "test.mutate", stages: ["play"], evaluate: (i) => { (i.manifest as { randomReward: string }).randomReward = "none"; return { reasons: [] }; } };
    const p = createSafetyPolicy({ rules: [mutator], now: () => FIXED_NOW });
    const d = p.evaluate(input("play", { randomReward: "paid_random" }));
    // The mutating rule throws on the frozen input ⇒ fail closed.
    expect(d.decision).toBe("BLOCK");
    expect(codes(d)).toContain("EVALUATOR_ERROR");
  });
});
