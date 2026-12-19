import { describe, expect, it } from "vitest";
import { createSafetyPolicy, deriveManifest, deriveManifestFromIds, evaluateAgeEligibility, evaluateSpec, rateManifest } from "@/safety";
import { example } from "../helpers";
import { FIXED_NOW, profileFor, unknownProfile, TEST_HASH_KEY } from "./helpers";

const policy = createSafetyPolicy({ now: () => FIXED_NOW, hashKey: TEST_HASH_KEY });
const ok = { status: "ok", flags: [] } as const;

describe("combat safety", () => {
  it("the combat sample's manifest is abstract combat, rated ALL_AGES, with no money or external comms", () => {
    const m = deriveManifest(example("slime-blaster"));
    expect(m.mechanics).toEqual(expect.arrayContaining(["attack:projectile", "enemy:chase", "action:enemy.spawn", "modifier:enemy.speed"]));
    expect(m.unknownMechanics).toEqual([]);
    expect(m.maxViolence).toBe("abstract");
    expect(m.contentCategories).toContain("abstract_combat");
    expect(rateManifest(m)).toBe("ALL_AGES");
    expect(m.monetization).toBe("none");
    expect(m.externalCommunication).toBe("none");
  });

  it("abstract combat is playable for the default (unknown age ⇒ CHILD) profile", () => {
    const spec = example("slime-blaster");
    expect(evaluateSpec(policy, spec, { profile: unknownProfile() }, ok).decision).toBe("ALLOW");
    expect(evaluateAgeEligibility(policy, spec, { profile: unknownProfile() }).decision).toBe("ALLOW");
  });

  it("anything more concrete than abstract combat is still blocked for children", () => {
    const base = deriveManifest(example("slime-blaster"));
    for (const [violence, category] of [["cartoon", "cartoon_combat"], ["fantasy", "fantasy_combat"], ["realistic", "realistic_violence"]] as const) {
      const m = { ...base, maxViolence: violence, contentCategories: [...base.contentCategories, category] };
      const d = policy.evaluate({ stage: "play", manifest: m, texts: [], signals: { status: "not_applicable" }, context: { profile: profileFor("CHILD") } });
      expect(d.decision).toBe("BLOCK");
      expect(d.reasons.map((r) => r.code)).toContain("RATING_EXCEEDS_PROFILE");
    }
  });

  it("the kill switch can disable shooting platform-wide", () => {
    const p = createSafetyPolicy({ now: () => FIXED_NOW, hashKey: TEST_HASH_KEY, flags: { version: "t", disabled: [{ mechanicId: "attack:projectile", reason: "test" }] } });
    const d = evaluateAgeEligibility(p, example("slime-blaster"), { profile: unknownProfile() });
    expect(d.decision).toBe("BLOCK");
    expect(d.reasons.map((r) => r.code)).toContain("MECHANIC_DISABLED");
    expect(evaluateAgeEligibility(p, example("coin-rush"), { profile: unknownProfile() }).decision).toBe("ALLOW");
  });

  it("unknown future combat mechanics cannot slip through for children", () => {
    const m = deriveManifestFromIds(["core:arena", "attack:projectile", "attack:flamethrower"]);
    const d = policy.evaluate({ stage: "play", manifest: m, texts: [], signals: { status: "not_applicable" }, context: { profile: profileFor("CHILD") } });
    expect(d.decision).toBe("BLOCK");
    expect(d.reasons.map((r) => r.code)).toContain("UNKNOWN_MECHANIC");
  });
});
