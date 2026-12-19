import { createSafetyPolicy, deriveManifest, resolveProfile, type AgeTier, type PolicyInput, type SafetyManifest } from "@/safety";
import { example } from "../helpers";

export const FIXED_NOW = "2026-10-03T12:00:00.000Z";
export const TEST_HASH_KEY = new TextEncoder().encode("test-audit-hash-key-0123456789");
export const policy = createSafetyPolicy({ now: () => FIXED_NOW, hashKey: TEST_HASH_KEY });

const BAND: Record<AgeTier, string> = { CHILD: "child", YOUNG_TEEN: "young_teen", TEEN: "teen", ADULT: "adult" };

export const profileFor = (tier: AgeTier) => resolveProfile({ ageCategory: { band: BAND[tier], verification: "verified" } });
export const unknownProfile = () => resolveProfile();

export const safeManifest = (): SafetyManifest => deriveManifest(example("floor-frenzy"));

export function input(stage: PolicyInput["stage"], over: Partial<SafetyManifest> = {}, ctx: Partial<PolicyInput["context"]> = {}, rest: Partial<PolicyInput> = {}): PolicyInput {
  return {
    stage,
    manifest: { ...safeManifest(), ...over },
    texts: [],
    signals: { status: "ok", flags: [] },
    context: { profile: profileFor("CHILD"), ...ctx },
    ...rest,
  };
}

export const codes = (d: { reasons: { code: string }[] }) => d.reasons.map((r) => r.code);
