/**
 * Small, dependency-free audio DSP used by the AI-DJ's audio mixer: a biquad low-pass (for the bass
 * split), a lookahead peak limiter, equal-power curves and loudness measurement. Pure functions on
 * Float32Arrays, so they run the same in the browser and in tests.
 */

/** Second-order low-pass (RBJ cookbook), processed sample by sample with its own state. */
export class LowPass {
  private b0: number; private b1: number; private b2: number; private a1: number; private a2: number;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(freq: number, rate: number, q = Math.SQRT1_2) {
    const w = (2 * Math.PI * freq) / rate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = ((1 - cos) / 2) / a0;
    this.b1 = (1 - cos) / a0;
    this.b2 = ((1 - cos) / 2) / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  step(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/**
 * Lookahead peak limiter: the output never exceeds `ceiling`. Gain drops ahead of a peak (lookahead
 * `lookMs`), and recovers smoothly (`releaseMs`). Adds `lookMs` of latency, which `flush` drains.
 */
export class Limiter {
  private readonly delay: Float32Array;
  private readonly look: number;
  private pos = 0;
  private gain = 1;
  private readonly release: number;
  /** Peak hold over the lookahead window (a simple monotone queue of [index, |x|]). */
  private q: [number, number][] = [];
  private n = 0;
  constructor(rate: number, private readonly ceiling = 0.89, lookMs = 5, releaseMs = 120) {
    this.look = Math.max(1, Math.round((rate * lookMs) / 1000));
    this.delay = new Float32Array(this.look);
    this.release = 1 - Math.exp(-1 / ((rate * releaseMs) / 1000));
  }
  step(x: number): number {
    const a = Math.abs(x);
    while (this.q.length && this.q[this.q.length - 1]![1] <= a) this.q.pop();
    this.q.push([this.n, a]);
    while (this.q[0]![0] <= this.n - this.look) this.q.shift();
    this.n++;
    const peak = this.q[0]![1];
    const target = peak > this.ceiling ? this.ceiling / peak : 1;
    // Down at once (the peak is still `look` samples away), up slowly.
    this.gain = target < this.gain ? target : this.gain + (target - this.gain) * this.release;
    const out = this.delay[this.pos]!;
    this.delay[this.pos] = x;
    this.pos = (this.pos + 1) % this.look;
    return out * this.gain;
  }
  get latency(): number { return this.look; }
}

/** Equal-power fade: 0 → 1 as p goes 0 → 1 (sin curve), so a crossfade keeps the loudness steady. */
export const ep = (p: number): number => Math.sin(Math.max(0, Math.min(1, p)) * Math.PI / 2);
/** Smooth 0 → 1 between a and b. */
export const ramp = (x: number, a: number, b: number): number => (x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a));

export const db = (x: number): number => 20 * Math.log10(Math.max(1e-9, x));

/**
 * Loudness in dB (RMS, gated like EBU R128 but without K-weighting): 400 ms blocks, blocks quieter
 * than -60 dB are ignored, then blocks more than 10 dB below the average of the rest. A simple,
 * explainable measure that is good enough to set tracks to the same level.
 */
export function loudnessDb(x: Float32Array, rate: number, from = 0, to = x.length): number {
  const block = Math.max(1, Math.round(rate * 0.4));
  const ms: number[] = [];
  for (let s = from; s + block <= to; s += block) {
    let sum = 0;
    for (let i = s; i < s + block; i++) sum += x[i]! * x[i]!;
    ms.push(sum / block);
  }
  const loud = ms.filter((v) => db(Math.sqrt(v)) > -60);
  if (!loud.length) return -90;
  const mean = loud.reduce((a, b) => a + b, 0) / loud.length;
  const gate = mean / 10;
  const kept = loud.filter((v) => v >= gate);
  return db(Math.sqrt(kept.reduce((a, b) => a + b, 0) / kept.length));
}

/** Short-term loudness (dB RMS) per window, for checking a mix for jumps and silences. */
export function loudnessCurve(x: ArrayLike<number>, rate: number, windowSec = 1, scale = 1): number[] {
  const w = Math.max(1, Math.round(rate * windowSec));
  const out: number[] = [];
  for (let s = 0; s + w <= x.length; s += w) {
    let sum = 0;
    for (let i = s; i < s + w; i++) { const v = x[i]! * scale; sum += v * v; }
    out.push(db(Math.sqrt(sum / w)));
  }
  return out;
}
