import type { Decision, PolicyDecision, ReasonCode, Stage } from "./types";

/**
 * Privacy-preserving audit trail. A SafetyEvent records what rule fired and
 * what was decided — never prompt text, creator text or personal data.
 */
export interface SafetyEvent {
  policyVersion: string;
  stage: Stage;
  decision: Decision;
  ruleIds: string[];
  reasonCodes: ReasonCode[];
  subjectHash: string;
  /** Game or content identifier, when one exists. */
  subjectId?: string;
  /** Pseudonymous actor reference (never an email, name or date of birth). */
  actorRef?: string;
  timestamp: string;
}

export function toSafetyEvent(d: PolicyDecision, ids: { subjectId?: string; actorRef?: string } = {}): SafetyEvent {
  return {
    policyVersion: d.policyVersion,
    stage: d.stage,
    decision: d.decision,
    ruleIds: [...new Set(d.reasons.map((r) => r.ruleId))].sort(),
    reasonCodes: [...new Set(d.reasons.map((r) => r.code))].sort(),
    subjectHash: d.subjectHash,
    ...(ids.subjectId ? { subjectId: ids.subjectId } : {}),
    ...(ids.actorRef ? { actorRef: ids.actorRef } : {}),
    timestamp: d.evaluatedAt,
  };
}

export interface AuditSink {
  record(event: SafetyEvent): void;
}

export class InMemoryAuditSink implements AuditSink {
  readonly events: SafetyEvent[] = [];
  constructor(private readonly limit = 1000) {}
  record(event: SafetyEvent): void {
    this.events.push(event);
    if (this.events.length > this.limit) this.events.shift();
  }
}

export class ConsoleAuditSink implements AuditSink {
  record(event: SafetyEvent): void {
    console.info("[safety]", JSON.stringify(event));
  }
}

/** Fan out to several sinks; a failing sink never breaks the decision path. */
export class MultiAuditSink implements AuditSink {
  constructor(private readonly sinks: AuditSink[]) {}
  record(event: SafetyEvent): void {
    for (const s of this.sinks) {
      try {
        s.record(event);
      } catch {
        /* auditing must not change the safety outcome */
      }
    }
  }
}
