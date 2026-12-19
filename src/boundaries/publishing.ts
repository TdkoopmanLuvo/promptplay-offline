import type { CreatorPublishState, PolicyDecision } from "@/safety/types";

/**
 * Publishing boundary. v0.1 games are local/private only. A future
 * publishing service must obtain a `publish`-stage PolicyDecision before any
 * state transition, and creator trust can never override a content BLOCK.
 */
export type PublishResult = { ok: true; state: CreatorPublishState } | { ok: false; reason: "DISABLED" | "POLICY"; decision?: PolicyDecision };

export interface PublishingService {
  requestState(gameId: string, target: CreatorPublishState): Promise<PublishResult>;
}

export class DisabledPublishing implements PublishingService {
  async requestState(_gameId: string, _target: CreatorPublishState): Promise<PublishResult> {
    return { ok: false, reason: "DISABLED" };
  }
}

/** Report reasons are codes, so reports never require storing free text. */
export type ReportReason = "inappropriate_content" | "contact_request" | "bullying" | "scam" | "other";

/** Moderation actions prepared for later: report, block, remove, restrict, kill switch. */
export type ModerationAction =
  | { kind: "report_game"; gameId: string; reason: ReportReason }
  | { kind: "report_creator"; creatorRef: string; reason: ReportReason }
  | { kind: "report_player"; playerRef: string; reason: ReportReason }
  | { kind: "block_player"; playerRef: string }
  | { kind: "remove_game"; gameId: string }
  | { kind: "restrict_creator"; creatorRef: string }
  | { kind: "disable_mechanic"; mechanicId: string };
