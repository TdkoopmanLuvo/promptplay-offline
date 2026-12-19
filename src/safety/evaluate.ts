import { DEFAULT_MECHANIC_FLAGS, type MechanicFlags } from "./flags";
import { hashValue, randomHashKey } from "./hash";
import { mostSevere } from "./order";
import { rateManifest } from "./rating";
import { RULES } from "./rules";
import { POLICY_VERSION } from "./version";
import type { PolicyDecision, PolicyInput, PolicyReason, Restriction, Rule, RuleEnv, SafetyPolicy } from "./types";

export interface PolicyOptions {
  rules?: readonly Rule[];
  flags?: MechanicFlags;
  version?: string;
  /** Injected clock (ISO string). Decisions are otherwise fully deterministic. */
  now?: () => string;
  /** Secret key for subject hashes (HMAC-SHA256). Defaults to a random per-process key. */
  hashKey?: Uint8Array;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** Subject identity: keyed hashes of what was evaluated — no raw text is retained. */
function subjectHash(input: PolicyInput, key: Uint8Array): string {
  return hashValue(
    {
      stage: input.stage,
      manifest: input.manifest ?? null,
      texts: input.texts.map((t) => [t.path, hashValue(t.value, key)]),
    },
    key,
  );
}

function failClosed(input: PolicyInput, version: string, now: () => string, detail: string, key: Uint8Array): PolicyDecision {
  let hash = "unhashable";
  try {
    hash = subjectHash(input, key);
  } catch {
    /* keep placeholder */
  }
  return {
    decision: "BLOCK",
    reasons: [{ code: "EVALUATOR_ERROR", ruleId: "evaluator", decision: "BLOCK", detail }],
    restrictions: [],
    policyVersion: version,
    stage: input?.stage ?? "spec",
    subjectHash: hash,
    evaluatedAt: now(),
  };
}

/**
 * The central, deterministic policy evaluator.
 *
 * - Runs every rule registered for the stage.
 * - A rule that throws becomes EVALUATOR_ERROR ⇒ BLOCK (fail closed).
 * - The most severe result wins; rules can only add severity.
 * - Every decision carries ≥ 1 machine-readable reason and the policy version.
 */
export function createSafetyPolicy(options: PolicyOptions = {}): SafetyPolicy {
  const rules = options.rules ?? RULES;
  const flags = options.flags ?? DEFAULT_MECHANIC_FLAGS;
  const version = options.version ?? POLICY_VERSION;
  const now = options.now ?? (() => new Date().toISOString());
  const disabled = new Set(flags.disabled.map((d) => d.mechanicId));
  const key = options.hashKey ?? randomHashKey();

  return {
    version,
    evaluate(rawInput: PolicyInput): PolicyDecision {
      let input: PolicyInput;
      try {
        input = deepFreeze(structuredClone(rawInput));
        if (!input || !input.context?.profile || !Array.isArray(input.texts) || !input.signals) {
          return failClosed(rawInput, version, now, "malformed_input", key);
        }
      } catch {
        return failClosed(rawInput, version, now, "malformed_input", key);
      }

      const reasons: PolicyReason[] = [];
      const restrictions: Restriction[] = [];
      let rating: RuleEnv["rating"];
      try {
        rating = input.manifest ? rateManifest(input.manifest) : undefined;
      } catch {
        return failClosed(input, version, now, "rating_failed", key);
      }
      const env: RuleEnv = { disabledMechanics: disabled, rating };

      for (const rule of rules) {
        if (!rule.stages.includes(input.stage)) continue;
        try {
          const result = rule.evaluate(input, env);
          reasons.push(...result.reasons);
          restrictions.push(...(result.restrictions ?? []));
        } catch {
          reasons.push({ code: "EVALUATOR_ERROR", ruleId: rule.id, decision: "BLOCK" });
        }
      }

      const decision = mostSevere(reasons.map((r) => r.decision));
      if (reasons.length === 0) reasons.push({ code: "OK", ruleId: "evaluator.default", decision: "ALLOW" });
      return {
        decision,
        reasons,
        restrictions: decision === "ALLOW" ? [] : restrictions,
        rating,
        policyVersion: version,
        stage: input.stage,
        subjectHash: subjectHash(input, key),
        evaluatedAt: now(),
      };
    },
  };
}

/** Only these outcomes may proceed to play. REQUIRE_REVIEW has no reviewer in v0.1, so it cannot play. */
export const isPlayable = (d: PolicyDecision) => d.decision === "ALLOW" || d.decision === "ALLOW_WITH_RESTRICTIONS";
