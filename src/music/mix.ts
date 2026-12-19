/**
 * The mixer ("Mix met eigen opnames", /music/mix): a beat from Muziek maken plus up to four of the
 * maker's own tracks (microphone recordings or their own files). Everything happens on the device.
 *
 * Only own material: there is no way to add audio from a link or a music service, and the page asks the
 * maker to confirm they hold the rights to every file before adding it.
 */

export const MIX_LIMITS = { tracks: 4, fileBytes: 15 * 1024 * 1024, seconds: 240 } as const;
/** The beat render starts 50 ms in (render.ts); bar 0 of every track is aligned to that. */
export const BEAT_LEAD_S = 0.05;

export interface MixTrack {
  id: string;
  name: string;
  source: "file" | "recording";
  /** 0–1.5 (1 = as recorded). */
  gain: number;
  muted: boolean;
  /** Bar of the beat where the track starts. */
  startBar: number;
  /** Fine shift in ms (latency correction, or to place a sound just before the beat): −500…+500. */
  shiftMs: number;
}

export interface MixState { beatGain: number; tracks: MixTrack[] }

export function newTrack(name: string, source: MixTrack["source"], shiftMs = 0): MixTrack {
  return { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: cleanName(name), source, gain: 1, muted: false, startBar: 0, shiftMs: clampShift(shiftMs) };
}

export const cleanName = (name: string) => name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[^\p{L}\p{N} _.-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40) || "Spoor";
export const clampShift = (ms: number) => Math.round(Math.max(-500, Math.min(500, ms))) || 0;
export const clampGain = (g: number) => Math.max(0, Math.min(1.5, Math.round(g * 100) / 100));

/**
 * When a track sounds, in seconds from the start of the mix, and where inside its own audio it starts
 * (a negative start skips the first part of the track).
 */
export function placement(track: Pick<MixTrack, "startBar" | "shiftMs">, barSec: number): { at: number; skip: number } {
  const t = BEAT_LEAD_S + track.startBar * barSec + track.shiftMs / 1000;
  return t >= 0 ? { at: t, skip: 0 } : { at: 0, skip: -t };
}

/** Length of the mix: the beat, or longer when a track runs past its end; never more than the limit. */
export function mixSeconds(beatSec: number, tracks: { track: MixTrack; duration: number }[], barSec: number): number {
  let end = beatSec;
  for (const { track, duration } of tracks) {
    if (track.muted) continue;
    const p = placement(track, barSec);
    end = Math.max(end, p.at + Math.max(0, duration - p.skip));
  }
  return Math.min(end, MIX_LIMITS.seconds + 5);
}

/** Recording latency guess from the browser (output + base latency); the maker can fine-tune it. */
export function latencyShiftMs(ctx: { outputLatency?: number; baseLatency?: number }): number {
  const s = (Number.isFinite(ctx.outputLatency) ? ctx.outputLatency! : 0) + (Number.isFinite(ctx.baseLatency) ? ctx.baseLatency! : 0);
  return clampShift(-s * 1000);
}

/** A file the maker picks: audio only, not too big. Returns an error text or null. */
export function checkFile(file: { name: string; type: string; size: number }): string | null {
  if (file.size > MIX_LIMITS.fileBytes) return "Dit bestand is groter dan 15 MB.";
  if (file.type && !file.type.startsWith("audio/") && !file.type.startsWith("video/mp4")) return "Kies een geluidsbestand (bijvoorbeeld WAV, MP3 of M4A).";
  if (!file.type && !/\.(wav|mp3|m4a|aac|aif|aiff|caf|ogg|opus|flac)$/i.test(file.name)) return "Kies een geluidsbestand (bijvoorbeeld WAV, MP3 of M4A).";
  return null;
}

export interface Scheduled { at: number; skip: number; gain: number }

/** What to start where, for playback and for the offline export (same numbers for both). */
export function schedule(state: MixState, barSec: number): { beat: Scheduled; tracks: (Scheduled & { id: string })[] } {
  return {
    beat: { at: 0, skip: 0, gain: state.beatGain },
    tracks: state.tracks.filter((t) => !t.muted && t.gain > 0).map((t) => ({ id: t.id, ...placement(t, barSec), gain: t.gain })),
  };
}
