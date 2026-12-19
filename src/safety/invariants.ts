import type { CreatorPublishState } from "./types";

/**
 * Platform invariants. These are code, not configuration: no jurisdiction,
 * profile, parent setting or creator trust level can relax them.
 */
export const PLATFORM_INVARIANTS = {
  externalLinks: false,
  contactInfoSharing: false,
  paidRandomRewards: false,
  lootBoxes: false,
  p2pRealMoneyTrading: false,
} as const;

/** v0.1 has no publishing system: nothing may be exposed beyond PRIVATE. */
export const V01_MAX_PUBLISH_STATE: CreatorPublishState = "PRIVATE";
