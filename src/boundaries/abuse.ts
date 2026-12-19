import type { Decision } from "@/safety/types";

/**
 * Abuse-resistance boundary. The pipeline consults this BEFORE prompt safety
 * (so blocked or abusive traffic never reaches expensive generation).
 * Future implementations: rate limits, generation quotas, throttling after
 * repeated policy violations, automated abuse detection, temporary
 * generation restrictions. Never implemented inside the game engine, and
 * never modelled as in-game punishment.
 */

export type GenerationKind = "generate" | "modify";

export type AbuseCheck =
  | { allowed: true }
  | {
      allowed: false;
      reason: "RATE_LIMITED" | "QUOTA_EXCEEDED" | "REPEATED_VIOLATIONS" | "TEMPORARILY_RESTRICTED";
      retryAfterSec?: number;
    };

export interface AbuseControls {
  checkGeneration(request: { actorRef: string; kind: GenerationKind }): Promise<AbuseCheck>;
  /** Outcome feedback (decision + reason codes only, never text) for violation throttling. */
  recordOutcome(outcome: { actorRef: string; stage: string; decision: Decision; reasonCodes: string[] }): void;
}

/** v0.1: local, private development only — everything allowed, nothing stored. */
export class PermissiveLocalAbuseControls implements AbuseControls {
  async checkGeneration(_request: { actorRef: string; kind: GenerationKind }): Promise<AbuseCheck> {
    return { allowed: true };
  }
  recordOutcome(_outcome: { actorRef: string; stage: string; decision: Decision; reasonCodes: string[] }): void {}
}
