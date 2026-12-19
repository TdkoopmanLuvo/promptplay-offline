import type { GameSpec } from "@/spec/schema";
import { deriveManifest } from "./manifest";
import { collectStrings } from "./text/scanners";
import type { ClassifierSignals, PolicyContext, PolicyDecision, PolicyInput, SafetyPolicy } from "./types";

/** Every string in the spec is scanned, so new text fields can never skip the scanners. */
export function specTexts(spec: GameSpec) {
  return collectStrings(spec);
}

/** Pipeline stages S4 + S5: derive the manifest and evaluate GameSpec safety. */
export function specPolicyInput(spec: GameSpec, context: PolicyContext, signals: ClassifierSignals): PolicyInput {
  return { stage: "spec", manifest: deriveManifest(spec), texts: specTexts(spec), signals, context };
}

export function evaluateSpec(policy: SafetyPolicy, spec: GameSpec, context: PolicyContext, signals: ClassifierSignals): PolicyDecision {
  return policy.evaluate(specPolicyInput(spec, context, signals));
}

/** Pipeline stage S8: may this actor play this game? */
export function evaluateAgeEligibility(policy: SafetyPolicy, spec: GameSpec, context: PolicyContext): PolicyDecision {
  return policy.evaluate({
    stage: "age_eligibility",
    manifest: deriveManifest(spec),
    texts: [],
    signals: { status: "not_applicable" },
    context,
  });
}
