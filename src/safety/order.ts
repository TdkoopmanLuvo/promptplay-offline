import { CONTENT_RATINGS, CREATOR_PUBLISH_ORDER, DECISIONS, type Access3, type ContentRating, type CreatorPublishState, type Decision, type FriendRequests, type Purchases } from "./types";

/** Ordered scales. `min` picks the more restrictive value, `max` the more severe. */
function scale<T extends string>(order: readonly T[]) {
  const rank = (v: T) => {
    const i = order.indexOf(v);
    // Unknown values rank as most restrictive for permissions (fail closed).
    return i < 0 ? -1 : i;
  };
  return {
    rank,
    min: (a: T, b: T): T => (rank(a) <= rank(b) ? a : b),
    max: (a: T, b: T): T => (rank(a) >= rank(b) ? a : b),
    exceeds: (value: T, limit: T) => rank(value) > rank(limit),
  };
}

export const ratingScale = scale<ContentRating>(CONTENT_RATINGS);
export const decisionScale = scale<Decision>(DECISIONS);
export const access3Scale = scale<Access3>(["off", "known_only", "on"]);
export const friendScale = scale<FriendRequests>(["off", "parent_approved", "invite_code", "open"]);
export const purchaseScale = scale<Purchases>(["disabled", "parent_approval", "enabled"]);
export const publishScale = scale<CreatorPublishState>(CREATOR_PUBLISH_ORDER);

export function mostSevere(decisions: Decision[]): Decision {
  return decisions.reduce<Decision>((acc, d) => decisionScale.max(acc, d), "ALLOW");
}
