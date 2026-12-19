"use client";

import { mixEvents, type MixEvent, type MixLayout } from "./dj";
import { encodeWav, normalize } from "./render";
import { Synth } from "./synth";

/**
 * Renders a DJ mix to audio on the device (OfflineAudioContext): every note of every song synthesised
 * at the mix tempo with the transition loudness applied, through the same compressor as a single song.
 * Nothing is uploaded.
 *
 * The mix is rendered in chunks of a few seconds, so playback can start after the first chunk while the
 * rest is still being made (a 4-minute mix is a lot of synthesis for a phone). Notes that ring past the
 * end of a chunk are kept: each chunk renders a tail, and the tails are added to the next chunk.
 */

export const MIX_RATE = 32_000;
export const CHUNK_SEC = 12;
const TAIL_SEC = 4;

type Offline = typeof OfflineAudioContext;
const offlineCtor = (): Offline => window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: Offline }).webkitOfflineAudioContext;

async function renderEvents(events: MixEvent[], from: number, seconds: number, rate: number): Promise<AudioBuffer> {
  const Ctx = offlineCtor();
  const ctx = new Ctx(1, Math.max(1, Math.ceil(seconds * rate)), rate);
  const bus = ctx.createDynamicsCompressor();
  bus.threshold.value = -16;
  bus.knee.value = 6;
  bus.ratio.value = 6;
  const master = ctx.createGain();
  master.gain.value = 0.9;
  bus.connect(master).connect(ctx.destination);
  const out = ctx.createGain();
  out.gain.value = 0.5;
  out.connect(bus);
  const synth = new Synth(ctx, false);
  for (const m of events) synth.voice(m.event, m.time - from, m.stepDur, m.song.music, out);
  return ctx.startRendering();
}

export interface MixChunk { at: number; buffer: AudioBuffer }

/** A mix being rendered: chunks arrive one by one; `done` gives the whole mix as one buffer. */
export interface MixRender {
  key: string;
  chunks: MixChunk[];
  total: number;
  seconds: number;
  done: Promise<AudioBuffer>;
  onChunk: Set<(c: MixChunk) => void>;
  cancel: () => void;
}

/** Start rendering a mix in chunks (bar 0 at 0.05 s, as for a single song). */
export function startMixRender(layout: MixLayout, key: string, rate = MIX_RATE, chunkSec = CHUNK_SEC): MixRender {
  const events = mixEvents(layout).sort((a, b) => a.time - b.time);
  const seconds = layout.seconds + 1;
  const total = Math.ceil(seconds / chunkSec);
  let cancelled = false;
  const r: MixRender = { key, chunks: [], total, seconds, onChunk: new Set(), cancel: () => { cancelled = true; }, done: Promise.resolve(null as unknown as AudioBuffer) };
  r.done = (async () => {
    const Ctx = offlineCtor();
    const length = Math.ceil(seconds * rate);
    const whole = new Ctx(1, 1, rate).createBuffer(1, length, rate);
    const data = whole.getChannelData(0);
    let i = 0;
    for (let k = 0; k < total; k++) {
      if (cancelled) throw new Error("cancelled");
      const from = k * chunkSec, to = from + chunkSec;
      const start = i;
      while (i < events.length && events[i]!.time < to) i++;
      const buf = await renderEvents(events.slice(start, i), from, Math.min(chunkSec + TAIL_SEC, seconds - from), rate);
      const src = buf.getChannelData(0);
      const at = Math.round(from * rate);
      for (let s = 0; s < src.length && at + s < length; s++) data[at + s]! += src[s]!;
      const chunk = { at: from, buffer: buf };
      r.chunks.push(chunk);
      for (const f of r.onChunk) f(chunk);
      await new Promise((res) => setTimeout(res, 0)); // let the page breathe between chunks
    }
    return whole;
  })();
  r.done.catch(() => {});
  return r;
}

/** The whole mix in one go (tests, small mixes). */
export async function renderMixBuffer(layout: MixLayout, rate = MIX_RATE): Promise<AudioBuffer> {
  return startMixRender(layout, "", rate).done;
}

/** WAV (mono, normalised to -1 dBFS) from a rendered mix; the buffer itself is not changed. */
export function mixWav(buffer: AudioBuffer): Blob {
  const copy = new (offlineCtor())(1, 1, buffer.sampleRate).createBuffer(1, buffer.length, buffer.sampleRate);
  copy.getChannelData(0).set(buffer.getChannelData(0));
  normalize(copy.getChannelData(0));
  return encodeWav(copy);
}
