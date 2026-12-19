"use client";

import { ADAPTIVE_ACCENTS, ADAPTIVE_LAYERS, type AdaptiveAccent, type AdaptiveLayer } from "@/music-engine/contract";

/**
 * Adaptive AI soundtrack in the browser.
 *
 * A pack is three recordings of the same groove made by the local music model: calm, normal and intense. They
 * run exactly in step (checked on the worker) and are cut to the same whole bars, so they can all play at once
 * and the game decides how much of each you hear. Changes happen on the next beat with a one-beat crossfade,
 * the way game studios do "vertical layering" by hand, but here the layers come from a game idea and a local
 * model, and follow the game's own moments (start, a moment coming up, the last seconds, a shared boost, the end).
 */

export interface AdaptivePack {
  /** One AudioBuffer per layer, in ADAPTIVE_LAYERS order, all the same length (a whole number of bars). */
  buffers: AudioBuffer[];
  bpm: number;
  bars: number;
  label: string;
  /** The maker's own pack job (to share it with a live room); absent for a pack fetched from a room. */
  jobId?: string;
  /** A ready-made pack from the AI soundtrack library (shared with a room by this id). */
  libraryId?: string;
  /** One-shot AI accents made from the same recording: a fill into a game moment, an ending phrase. */
  accents?: Partial<Record<AdaptiveAccent, AudioBuffer>>;
  /** The artist's own song (src/music/artist-stems.ts), not AI: kept on this device, never shared. */
  artist?: boolean;
}

export type AdaptiveTarget = AdaptiveLayer | "end" | "end_loop";

/** Layer gains (calm, normal, intense) per target. Intense keeps some of the normal layer underneath. */
export const TARGET_GAINS: Record<AdaptiveTarget, [number, number, number]> = {
  calm: [1, 0, 0],
  normal: [0, 1, 0],
  intense: [0, 0.35, 1],
  end_loop: [0.55, 0, 0],
  end: [0, 0, 0],
};

/** Which layer the game calls for right now. Pure, so it can be tested without audio. */
export function adaptiveTarget(s: { bar: number; startBars: number; cue: boolean; finale: boolean; rush: boolean; ended: boolean; endLoop: boolean }): AdaptiveTarget {
  if (s.ended) return s.endLoop ? "end_loop" : "end";
  if (s.finale || s.rush || s.cue) return "intense";
  if (s.bar < s.startBars) return "calm";
  return "normal";
}

/** Time of the next beat at or after `t` on a grid that starts at `anchor`. */
export function nextBeat(t: number, anchor: number, beat: number): number {
  return anchor + Math.max(0, Math.ceil((t - anchor) / beat - 1e-9)) * beat;
}

/**
 * Frames at the decoded rate. decodeAudioData resamples to the audio context's rate (44.1 kHz on many
 * computers, 48 kHz on most phones), so the worker's frame counts (at the pack's own rate) are scaled.
 */
export const framesAt = (frames: number, packRate: number | undefined, rate: number) => (packRate && packRate !== rate ? Math.round((frames * rate) / packRate) : frames);

/** Split a decoded pack WAV (layers one after the other) into one AudioBuffer per layer. */
export function splitPack(ctx: BaseAudioContext, all: AudioBuffer, packFrames: number, packRate?: number): AudioBuffer[] {
  const layerFrames = framesAt(packFrames, packRate, all.sampleRate);
  return ADAPTIVE_LAYERS.map((_, i) => {
    const b = ctx.createBuffer(all.numberOfChannels, layerFrames, all.sampleRate);
    for (let c = 0; c < all.numberOfChannels; c++) b.copyToChannel(all.getChannelData(c).subarray(i * layerFrames, (i + 1) * layerFrames), c);
    return b;
  });
}

/** The accents after the layers in a pack WAV (their lengths from the worker's report, in ADAPTIVE_ACCENTS order). */
export function splitAccents(ctx: BaseAudioContext, all: AudioBuffer, packFrames: number, frames: Partial<Record<AdaptiveAccent, number>> | undefined, packRate?: number): Partial<Record<AdaptiveAccent, AudioBuffer>> {
  const out: Partial<Record<AdaptiveAccent, AudioBuffer>> = {};
  let at = ADAPTIVE_LAYERS.length * framesAt(packFrames, packRate, all.sampleRate);
  for (const name of ADAPTIVE_ACCENTS) {
    const n = frames?.[name] ? framesAt(frames[name]!, packRate, all.sampleRate) : 0;
    if (!n) continue;
    if (at + n > all.length + 2) continue;
    const len = Math.min(n, all.length - at);
    const b = ctx.createBuffer(all.numberOfChannels, len, all.sampleRate);
    for (let c = 0; c < all.numberOfChannels; c++) b.copyToChannel(all.getChannelData(c).subarray(at, at + len), c);
    out[name] = b;
    at += n;
  }
  return out;
}

/**
 * When a fill should play so that its last downbeat lands on the game moment: it ends on the bar line nearest
 * to the moment and starts one bar earlier, or later (part of the fill) when that is already past. Null when
 * less than one beat of it would be left. Pure, so it can be tested without audio.
 */
export function fillTiming(now: number, momentAt: number, anchor: number, beat: number): { start: number; offset: number; end: number } | null {
  const bar = beat * 4;
  const end = anchor + Math.round((momentAt - anchor) / bar) * bar;
  const start = Math.max(nextBeat(now + 0.02, anchor, beat), end - bar);
  if (end - start < beat - 1e-6) return null;
  return { start, offset: start - (end - bar), end };
}

/** Packs ready on this page, by the game's music code (settings.encodeMusic). Kept in memory only. */
const packs = new Map<string, AdaptivePack>();
const listeners = new Set<() => void>();
export function setAdaptivePack(code: string, pack: AdaptivePack | null): void {
  if (pack) packs.set(code, pack);
  else packs.delete(code);
  for (const fn of listeners) fn();
}
export const adaptivePackFor = (code: string): AdaptivePack | null => packs.get(code) ?? null;
export function onAdaptivePacks(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** One running adaptive soundtrack: three looping sources on one bar grid, with a gain per layer. */
export class AdaptiveRun {
  private sources: AudioBufferSourceNode[] | null = null;
  private gains: GainNode[];
  private accentOut: GainNode;
  private oneShots: AudioBufferSourceNode[] = [];
  /** Until when an accent has the floor (no layer change before that). */
  private holdUntil = 0;
  /** Seconds each layer was the target, and how often each accent played (for the player's own rating). */
  private heardSince = Number.NaN;
  readonly heard: Record<AdaptiveLayer, number> = { calm: 0, normal: 0, intense: 0 };
  readonly played: Record<AdaptiveAccent, number> = { fill: 0, ending: 0 };
  private anchor = Number.NaN;
  target: AdaptiveTarget | null = null;
  readonly beat: number;
  readonly loopSec: number;

  constructor(private ctx: AudioContext, readonly pack: AdaptivePack, out: AudioNode) {
    this.beat = 60 / pack.bpm;
    this.loopSec = pack.buffers[0]!.duration;
    this.gains = pack.buffers.map((_, i) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      // The model's re-arrangements differ in parts and timbre, not always in energy: shape them so the roles
      // are always audible. Calm: muffled and softer. Intense: brighter and a little louder.
      const layer = ADAPTIVE_LAYERS[i];
      if (layer === "calm") {
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass"; lp.frequency.value = 1400; lp.Q.value = 0.5;
        const soft = ctx.createGain(); soft.gain.value = 0.75;
        g.connect(lp).connect(soft).connect(out);
      } else if (layer === "intense") {
        const hs = ctx.createBiquadFilter();
        hs.type = "highshelf"; hs.frequency.value = 3000; hs.gain.value = 4;
        const loud = ctx.createGain(); loud.gain.value = 1.1;
        g.connect(hs).connect(loud).connect(out);
      } else g.connect(out);
      return g;
    });
    this.accentOut = ctx.createGain();
    this.accentOut.connect(out);
  }

  /** Keep the loop locked to the song's bar 0 (`startCtx`): (re)start when it moved more than 40 ms. */
  sync(startCtx: number): void {
    if (this.sources && Math.abs(startCtx - this.anchor) < 0.04) return;
    this.stopSources();
    const now = this.ctx.currentTime;
    const when = Math.max(now + 0.02, startCtx);
    const offset = (((when - startCtx) % this.loopSec) + this.loopSec) % this.loopSec;
    this.sources = this.pack.buffers.map((buffer, i) => {
      const s = this.ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.loopStart = 0;
      s.loopEnd = buffer.duration;
      s.connect(this.gains[i]!);
      s.start(when, offset);
      return s;
    });
    this.anchor = startCtx;
    if (this.target) this.apply(this.target, when, 0.03);
  }

  /** Move to `target` on the next beat, with a crossfade of one beat (two bars when the round ends). */
  setTarget(target: AdaptiveTarget): void {
    if (target === this.target) return;
    this.count();
    this.target = target;
    if (!this.sources) return;
    // During an accent the layers wait; the layer the game asks for comes in when the accent ends.
    const t = Math.max(this.holdUntil, nextBeat(this.ctx.currentTime + 0.01, this.anchor, this.beat));
    this.apply(target, t, target === "end" || target === "end_loop" ? this.beat * 8 : this.beat);
  }

  private count(): void {
    const now = this.ctx.currentTime;
    if (this.target && (ADAPTIVE_LAYERS as readonly string[]).includes(this.target) && Number.isFinite(this.heardSince)) this.heard[this.target as AdaptiveLayer] += Math.max(0, now - this.heardSince);
    this.heardSince = now;
  }

  /** Heard seconds per layer so far (whole seconds). */
  heardSeconds(): Record<AdaptiveLayer, number> {
    this.count();
    return { calm: Math.round(this.heard.calm), normal: Math.round(this.heard.normal), intense: Math.round(this.heard.intense) };
  }

  hasAccent(name: AdaptiveAccent): boolean { return Boolean(this.pack.accents?.[name]); }

  /**
   * A game moment comes at `momentAt` (audio time): play the AI fill so that it lands on it, with the layers
   * dipped underneath. Returns false when there is no fill or no time for one (the layer change still happens).
   */
  fill(momentAt: number): boolean {
    const buffer = this.pack.accents?.fill;
    if (!buffer || !this.sources) return false;
    const t = fillTiming(this.ctx.currentTime, momentAt, this.anchor, this.beat);
    if (!t || t.start < this.holdUntil) return false;
    this.oneShot(buffer, t.start, t.offset, t.end - t.start);
    this.dip(t.start, t.end, 0.2);
    this.holdUntil = t.end;
    this.played.fill += 1;
    return true;
  }

  /** The round ends: on the next bar line the layers fade in one beat and the AI ending phrase plays. */
  ending(): boolean {
    const buffer = this.pack.accents?.ending;
    if (!buffer || !this.sources) return false;
    const bar = this.beat * 4;
    const now = this.ctx.currentTime;
    const t = Math.max(this.holdUntil, this.anchor + Math.ceil((now + 0.05 - this.anchor) / bar) * bar);
    this.count();
    this.target = "end";
    this.oneShot(buffer, t, 0, buffer.duration);
    this.apply("end", t, this.beat);
    this.holdUntil = t + buffer.duration;
    this.played.ending += 1;
    return true;
  }

  private oneShot(buffer: AudioBuffer, when: number, offset: number, duration: number): void {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.connect(this.accentOut);
    s.start(when, offset, duration);
    s.onended = () => { s.disconnect(); this.oneShots = this.oneShots.filter((x) => x !== s); };
    this.oneShots.push(s);
  }

  /** Layers down to `level` of their target for [from, to], short ramps at both edges. */
  private dip(from: number, to: number, level: number): void {
    const gains = TARGET_GAINS[this.target ?? "normal"];
    this.gains.forEach((g, i) => {
      g.gain.cancelScheduledValues(from);
      g.gain.setValueAtTime(g.gain.value, Math.max(this.ctx.currentTime, from - 0.03));
      g.gain.linearRampToValueAtTime(gains[i]! * level, from);
    });
    this.holdUntil = to;
    // Back to whatever the game asks for when the fill ends (setTarget during the fill waits for holdUntil).
    this.apply(this.target ?? "normal", to, 0.03);
  }

  private apply(target: AdaptiveTarget, t: number, ramp: number): void {
    const gains = TARGET_GAINS[target];
    this.gains.forEach((g, i) => {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, Math.max(this.ctx.currentTime, t - 0.001));
      g.gain.linearRampToValueAtTime(gains[i]!, t + ramp);
    });
  }

  /** The layer you mostly hear now (for status and checks). */
  audible(): AdaptiveLayer | "silent" {
    const v = this.gains.map((g) => g.gain.value);
    const i = v.indexOf(Math.max(...v));
    return v[i]! < 0.05 ? "silent" : ADAPTIVE_LAYERS[i]!;
  }

  stopSources(): void {
    for (const s of [...(this.sources ?? []), ...this.oneShots]) { try { s.stop(); } catch { /* already stopped */ } s.disconnect(); }
    this.sources = null;
    this.oneShots = [];
    this.holdUntil = 0;
  }

  stop(): void {
    this.count();
    this.stopSources();
    for (const g of this.gains) g.disconnect();
    this.accentOut.disconnect();
  }
}
