/**
 * Online DJ preview (5 Dec 2026): in the browser a mix plays as a preview of PREVIEW_SEC seconds; the whole mix is
 * heard by downloading it. Rendering, the WAV and the music video still use the whole mix.
 */
export const PREVIEW_SEC = 30;

/** Seconds of preview left when playback started at `startedAt` (mix seconds) and is now at `now`. */
export function previewLeft(startedAt: number, now: number): number {
  return Math.max(0, PREVIEW_SEC - Math.max(0, now - startedAt));
}

export const PREVIEW_NOTE = `Online hoor je een preview van ${PREVIEW_SEC} seconden. Download de mix om hem helemaal te horen.`;
