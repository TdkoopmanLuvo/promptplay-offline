/**
 * De Speellijst LIVE (8 Dec 2026): helpers for the big-screen view at /speellijst/live, made to be streamed
 * (OBS: browser source 1920×1080). Pure functions, so they can be tested without a browser.
 */

/** How many games of the chart the live view cycles through. */
export const LIVE_TOP = 5;
/** How often the ranking of the game on screen is fetched again. */
export const LIVE_BOARD_MS = 5_000;
/** How often the chart itself (places, plays) is fetched again. */
export const LIVE_CHART_MS = 60_000;
/** With "auto" on, the next game comes on screen after this long. */
export const LIVE_AUTO_MS = 3 * 60_000;

/** The link viewers type: host + /fan/<id>, without "https://" (shorter to read on a stream). */
export function liveLink(origin: string, id: string): string {
  return `${origin.replace(/^https?:\/\//, "").replace(/\/+$/, "")}/fan/${id}`;
}

/** The next or previous place, wrapping around; 0 when there is nothing to show. */
export function stepIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((current + delta) % length) + length) % length;
}

/** Which game to show first: the one named in ?game=, if it is in the top, else number 1. */
export function startIndex(ids: string[], wanted: string | null | undefined): number {
  const i = wanted ? ids.indexOf(wanted) : -1;
  return i >= 0 ? i : 0;
}

/** "12.345" style points for a big screen. */
export function points(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString("nl-NL");
}
