"use client";

import { loadClip } from "./clips";
import { MIX_LIMITS, mixSeconds, schedule, type MixState, type MixTrack } from "./mix";
import { normalize } from "./render";

/**
 * The mixer's saved state (beat + the maker's own tracks) and the offline render of a mix. Shared by the
 * mixer (WAV export) and the dance video (beat with own recordings as the sound of the video).
 * Everything stays on the device: the state in localStorage, the tracks in IndexedDB (clips.ts).
 */

export const MIX_STATE_KEY = "promptplay.mix.v1";
export interface StoredMix { code: string; beatGain: number; tracks: MixTrack[] }

export function readStoredMix(): StoredMix | null {
  try {
    const s = JSON.parse(localStorage.getItem(MIX_STATE_KEY) ?? "null") as StoredMix | null;
    if (!s || typeof s.code !== "string" || !Array.isArray(s.tracks)) return null;
    return { code: s.code, beatGain: typeof s.beatGain === "number" ? s.beatGain : 0.8, tracks: s.tracks.slice(0, MIX_LIMITS.tracks) };
  } catch { return null; }
}
export function writeStoredMix(s: StoredMix): void {
  try { localStorage.setItem(MIX_STATE_KEY, JSON.stringify(s)); } catch { /* full or private */ }
}
/** Tracks that would sound in the mix (not muted, not silent). */
export const audibleTracks = (s: Pick<MixState, "tracks">) => s.tracks.filter((t) => !t.muted && t.gain > 0);

/** Decode the stored own tracks (from IndexedDB) that are not decoded yet. Unreadable ones are skipped. */
export async function decodeTracks(ctx: BaseAudioContext, tracks: MixTrack[], have: Record<string, AudioBuffer> = {}): Promise<Record<string, AudioBuffer>> {
  const next = { ...have };
  for (const t of tracks) {
    if (next[t.id]) continue;
    const blob = await loadClip(t.id);
    if (!blob) continue;
    try { next[t.id] = await ctx.decodeAudioData(await blob.arrayBuffer()); } catch { /* unreadable: skip */ }
  }
  return next;
}

/**
 * Beat plus own tracks, rendered offline and normalised (mono). `seconds` fixes the length (the dance
 * video cuts the mix at the video length); without it the mix runs until the last track ends.
 */
export async function renderMix(beat: AudioBuffer, state: MixState, bufs: Record<string, AudioBuffer>, barSec: number, seconds?: number, rate = 44_100): Promise<AudioBuffer> {
  const parts = state.tracks.filter((t) => bufs[t.id]).map((t) => ({ track: t, duration: bufs[t.id]!.duration }));
  const length = seconds ?? mixSeconds(beat.duration, parts, barSec);
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const off = new Offline(1, Math.max(1, Math.ceil(length * rate)), rate);
  const plan = schedule(state, barSec);
  const place = (b: AudioBuffer, at: number, skip: number, gain: number) => {
    if (skip >= b.duration || at >= length) return;
    const src = off.createBufferSource(); src.buffer = b;
    const g = off.createGain(); g.gain.value = gain;
    src.connect(g).connect(off.destination);
    src.start(at, skip);
  };
  place(beat, 0, 0, plan.beat.gain);
  for (const t of plan.tracks) { const b = bufs[t.id]; if (b) place(b, t.at, t.skip, t.gain); }
  const out = await off.startRendering();
  normalize(out.getChannelData(0));
  return out;
}
