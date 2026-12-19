import { analyseRiff, flipPlan, flipSong, FLIP_MAX_SEC, loopRiff, mixFlip, type FlipPlan, type FlipStyle, type RiffInfo } from "./flip";
import { encodeWavData, renderSongBuffer } from "./render";

/** Flip in the browser: decode → analyse → plan → beat + riff → WAV. Nothing is uploaded. */

export const FLIP_RATE = 44_100;

/** The riff as mono samples at FLIP_RATE (at most FLIP_MAX_SEC + 2 seconds). */
export async function decodeRiff(file: Blob): Promise<Float32Array> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const seconds = Math.min(buf.duration, FLIP_MAX_SEC + 2);
    const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    const off = new Offline(1, Math.max(1, Math.ceil(seconds * FLIP_RATE)), FLIP_RATE);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination); // channels are mixed down to mono, resampled to FLIP_RATE
    src.start(0);
    return (await off.startRendering()).getChannelData(0).slice();
  } finally {
    void ctx.close();
  }
}

export interface FlipResult { riff: RiffInfo; plan: FlipPlan; wav: Blob; seconds: number }

/** Make a flip of a decoded riff. `tempo` overrides the tempo found (a maker who knows it), null = as found. */
export async function makeFlip(x: Float32Array, style: FlipStyle, opts: { tempo?: number | null; seconds?: number; seed?: number } = {}): Promise<FlipResult> {
  const found = analyseRiff(x, FLIP_RATE);
  const riff: RiffInfo = opts.tempo ? { ...found, bpm: opts.tempo } : found;
  const plan = flipPlan(riff, style, opts.seconds ?? 30);
  const beat = (await renderSongBuffer(flipSong(plan, opts.seed ?? 1), FLIP_RATE)).getChannelData(0);
  const loop = loopRiff(x, FLIP_RATE, riff, plan);
  const mixed = mixFlip(beat, loop, FLIP_RATE);
  return { riff, plan, wav: encodeWavData(mixed, FLIP_RATE), seconds: mixed.length / FLIP_RATE };
}
