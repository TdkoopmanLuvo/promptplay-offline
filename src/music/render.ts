"use client";

import { STEPS_PER_BAR } from "./compose";
import { songBarEvents, songSeconds, type Song } from "./song";
import { Synth } from "./synth";

/**
 * Renders a whole song to a WAV file on the device (OfflineAudioContext), with the same synthesis
 * as live playback. Nothing is uploaded; no server work.
 */
export async function renderSongWav(song: Song, sampleRate = 32_000): Promise<Blob> {
  const buffer = await renderSongBuffer(song, sampleRate);
  normalize(buffer.getChannelData(0));
  return encodeWav(buffer);
}

/** The whole song as an AudioBuffer (mono), not normalised; used by the mixer as the beat track. */
export async function renderSongBuffer(song: Song, sampleRate = 44_100): Promise<AudioBuffer> {
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const seconds = songSeconds(song) + 1;
  const ctx = new Offline(1, Math.ceil(seconds * sampleRate), sampleRate);
  const bus = ctx.createDynamicsCompressor();
  bus.threshold.value = -16;
  bus.knee.value = 6;
  bus.ratio.value = 6;
  const master = ctx.createGain();
  master.gain.value = 0.9;
  bus.connect(master).connect(ctx.destination);
  const out = ctx.createGain();
  out.gain.value = 0.5; // same headroom as live playback
  out.connect(bus);
  const synth = new Synth(ctx, false);
  const stepDur = 15 / song.music.bpm;
  for (let bar = 0; ; bar++) {
    const events = songBarEvents(song, bar);
    if (events === null) break;
    for (const e of events) synth.voice(e, 0.05 + (bar * STEPS_PER_BAR + e.step) * stepDur, stepDur, song.music, out);
  }
  return ctx.startRendering();
}

/** Bring the loudest peak to -1 dBFS, so the file is loud enough next to other audio in a video app. */
export function normalize(data: Float32Array, target = 0.89): void {
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]!));
  if (peak < 1e-4) return;
  const gain = Math.min(4, target / peak);
  for (let i = 0; i < data.length; i++) data[i]! *= gain;
}

/** Samples up to the end of the sound plus a short tail (trailing digital silence cut off). */
export function soundLength(data: Float32Array, rate: number, tailSec = 0.25): number {
  let last = data.length - 1;
  while (last > 0 && Math.abs(data[last]!) < 1e-3) last--;
  return Math.min(data.length, last + Math.round(rate * tailSec));
}

/** 16-bit PCM WAV, mono. `length` cuts the file short (default: the whole buffer). */
export function encodeWav(buffer: AudioBuffer, length?: number): Blob {
  const data = length === undefined ? buffer.getChannelData(0) : buffer.getChannelData(0).subarray(0, length);
  const bytes = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(bytes);
  const text = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  text(0, "RIFF"); v.setUint32(4, 36 + data.length * 2, true); text(8, "WAVE");
  text(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, buffer.sampleRate, true); v.setUint32(28, buffer.sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i]!)) * 0x7fff, true);
  return new Blob([bytes], { type: "audio/wav" });
}

/**
 * Any bar-by-bar piece (the game soundtrack) to a WAV file on the device, with the same synthesis as
 * live playback. `bars(bar)` gives the notes of a bar, null after the last one.
 *
 * Rendered in chunks of 16 bars (each with a tail long enough for risers and held chords, added on top
 * of the next chunk), so a 10-minute soundtrack does not build one huge audio graph, the page stays
 * responsive and `onProgress` can show how far it is.
 */
export async function renderBarsWav(
  m: import("./settings").MusicSettings, bars: (bar: number) => import("./compose").NoteEvent[] | null, seconds: number,
  sampleRate = 32_000, onProgress?: (p: number) => void,
): Promise<Blob> {
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const all: import("./compose").NoteEvent[][] = [];
  for (let bar = 0; ; bar++) { const ev = bars(bar); if (ev === null) break; all.push(ev); }
  const stepDur = 15 / m.bpm;
  const barSec = STEPS_PER_BAR * stepDur;
  const CHUNK = 16;
  const tail = 4 * barSec + 3;
  const out = new Float32Array(Math.ceil((Math.max(seconds, all.length * barSec) + tail + 0.1) * sampleRate));
  for (let b0 = 0; b0 < all.length; b0 += CHUNK) {
    const b1 = Math.min(all.length, b0 + CHUNK);
    const ctx = new Offline(1, Math.ceil(((b1 - b0) * barSec + tail + 0.05) * sampleRate), sampleRate);
    const bus = ctx.createDynamicsCompressor();
    bus.threshold.value = -16;
    bus.knee.value = 6;
    bus.ratio.value = 6;
    const master = ctx.createGain();
    master.gain.value = 0.9;
    bus.connect(master).connect(ctx.destination);
    const gain = ctx.createGain();
    gain.gain.value = 0.5;
    gain.connect(bus);
    const synth = new Synth(ctx, false);
    for (let bar = b0; bar < b1; bar++) for (const e of all[bar]!) synth.voice(e, 0.05 + ((bar - b0) * STEPS_PER_BAR + e.step) * stepDur, stepDur, m, gain);
    const data = (await ctx.startRendering()).getChannelData(0);
    const off = Math.round(b0 * barSec * sampleRate);
    for (let i = 0; i < data.length && off + i < out.length; i++) out[off + i]! += data[i]!;
    onProgress?.(b1 / all.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  normalize(out);
  return encodeWavData(out.subarray(0, soundLength(out, sampleRate)), sampleRate);
}

/** 16-bit PCM WAV, mono, from samples. */
export function encodeWavData(data: Float32Array, sampleRate: number): Blob {
  const bytes = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(bytes);
  const text = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  text(0, "RIFF"); v.setUint32(4, 36 + data.length * 2, true); text(8, "WAVE");
  text(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i]!)) * 0x7fff, true);
  return new Blob([bytes], { type: "audio/wav" });
}
