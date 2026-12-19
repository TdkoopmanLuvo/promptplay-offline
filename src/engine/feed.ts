import type { FeedItem, World } from "./types";

const FEED_LIMIT = 30;

export function announce(w: World, item: Omit<FeedItem, "tick">): void {
  w.feed.push({ tick: w.tick, ...item });
  if (w.feed.length > FEED_LIMIT) w.feed.splice(0, w.feed.length - FEED_LIMIT);
}
