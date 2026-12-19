import type { Decision, PolicyDecision, ReasonCode, Stage } from "./types";

/**
 * Privacy-preserving safety metrics: aggregate counters keyed by stage,
 * decision, reason code and policy version. No text, no identifiers.
 */
export interface MetricsSnapshot {
  total: number;
  byDecision: Record<Decision, number>;
  byReason: Partial<Record<ReasonCode, number>>;
  byStage: Partial<Record<Stage, number>>;
  byPolicyVersion: Record<string, number>;
  requireReviewRate: number;
  classifierUnavailableRate: number;
  evaluatorErrorRate: number;
}

export class SafetyMetrics {
  private total = 0;
  private byDecision: Record<Decision, number> = { ALLOW: 0, ALLOW_WITH_RESTRICTIONS: 0, REQUIRE_REVIEW: 0, BLOCK: 0 };
  private byReason: Partial<Record<ReasonCode, number>> = {};
  private byStage: Partial<Record<Stage, number>> = {};
  private byVersion: Record<string, number> = {};
  private classifierUnavailable = 0;
  private evaluatorErrors = 0;

  record(d: PolicyDecision): void {
    this.total += 1;
    this.byDecision[d.decision] += 1;
    this.byStage[d.stage] = (this.byStage[d.stage] ?? 0) + 1;
    this.byVersion[d.policyVersion] = (this.byVersion[d.policyVersion] ?? 0) + 1;
    const codes = new Set(d.reasons.map((r) => r.code));
    for (const c of codes) this.byReason[c] = (this.byReason[c] ?? 0) + 1;
    if (codes.has("CLASSIFIER_UNAVAILABLE")) this.classifierUnavailable += 1;
    if (codes.has("EVALUATOR_ERROR")) this.evaluatorErrors += 1;
  }

  snapshot(): MetricsSnapshot {
    const rate = (n: number) => (this.total === 0 ? 0 : n / this.total);
    return {
      total: this.total,
      byDecision: { ...this.byDecision },
      byReason: { ...this.byReason },
      byStage: { ...this.byStage },
      byPolicyVersion: { ...this.byVersion },
      requireReviewRate: rate(this.byDecision.REQUIRE_REVIEW),
      classifierUnavailableRate: rate(this.classifierUnavailable),
      evaluatorErrorRate: rate(this.evaluatorErrors),
    };
  }
}
