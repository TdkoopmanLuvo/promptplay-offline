import { createSafetyPolicy, deriveManifest, isPlayable, resolveProfile, scanTexts, specTexts } from "@/safety";
import { parseGameSpec, type GameSpec } from "@/spec/schema";
import { hasErrors, validateSemantics } from "@/spec/semantic";

/**
 * Deterministic re-check for specs restored from local storage (undo history).
 * No AI involved: structure, semantics, text scanners and age eligibility for
 * the default (unknown age ⇒ CHILD) profile.
 */
let policy: ReturnType<typeof createSafetyPolicy> | null = null;

export function locallyValidSpec(input: unknown): GameSpec | null {
  const parsed = parseGameSpec(input);
  if (!parsed.ok || hasErrors(validateSemantics(parsed.spec))) return null;
  if (scanTexts(specTexts(parsed.spec)).length > 0) return null;
  policy ??= createSafetyPolicy();
  const d = policy.evaluate({
    stage: "age_eligibility",
    manifest: deriveManifest(parsed.spec),
    texts: [],
    signals: { status: "not_applicable" },
    context: { profile: resolveProfile() },
  });
  return isPlayable(d) ? parsed.spec : null;
}
