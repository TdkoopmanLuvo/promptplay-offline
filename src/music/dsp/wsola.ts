/**
 * Time-stretching without changing pitch (WSOLA: waveform-similarity overlap-add), driven by a time
 * map from output samples to input samples. The DJ uses it to play a track a few percent faster or
 * slower so its beats land on the mix's bar grid.
 *
 * - Frames of 1024 samples with a Hann window, 50 % overlap: frames that follow on exactly (rate 1)
 *   add up to the original signal, sample for sample.
 * - Each new frame is taken near where the time map says, shifted by at most `search` samples to the
 *   place that best continues the previous frame (no phasing or clicks).
 * - The map is followed absolutely, so the error never adds up: at every anchor the output is within
 *   `search` samples (8 ms at 32 kHz) of the exact beat.
 */

export type TimeMap = (out: number) => number;

/** Piecewise-linear map through anchors [outSample, inSample]; slope 1 before the first and after the last. */
export function anchorMap(anchors: [number, number][]): TimeMap {
  const a = [...anchors].sort((x, y) => x[0] - y[0]);
  if (a.length === 0) return (o) => o;
  return (o) => {
    if (o <= a[0]![0]) return a[0]![1] + (o - a[0]![0]);
    const last = a[a.length - 1]!;
    if (o >= last[0]) return last[1] + (o - last[0]);
    let lo = 0, hi = a.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (a[mid]![0] <= o) lo = mid; else hi = mid; }
    const [o0, i0] = a[lo]!, [o1, i1] = a[hi]!;
    return i0 + ((o - o0) * (i1 - i0)) / (o1 - o0);
  };
}

const N = 1024;
const HA = N / 2;
const WINDOW = (() => {
  const w = new Float32Array(N);
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); // periodic Hann: overlaps sum to 1
  return w;
})();

/**
 * Streams the stretched signal: `read(n)` gives the next n output samples, starting at output sample
 * `origin` (the map is evaluated at absolute output positions).
 */
export class Wsola {
  private frame = 0;
  private prevIn = Number.NaN;
  private readonly acc = new Float32Array(N);
  private ready: Float32Array = new Float32Array(0);
  private readyPos = 0;
  /** Frames where a shift search ran (for checks). */
  searched = 0;

  constructor(private readonly src: Float32Array, private readonly map: TimeMap, private readonly origin: number, private readonly search = 256) {
    // Start one frame early, so the first output sample already has two overlapping frames.
    this.frame = -1;
    this.next();
  }

  private sample(i: number): number { return i >= 0 && i < this.src.length ? this.src[i]! : 0; }

  /** One synthesis frame: Ha new output samples. */
  private next(): Float32Array {
    const outPos = this.origin + this.frame * HA;
    const nominal = Math.round(this.map(outPos));
    let pos = nominal;
    if (Number.isFinite(this.prevIn)) {
      const natural = this.prevIn + HA;
      const slope = this.map(outPos + HA) - this.map(outPos);
      if (Math.abs(nominal - natural) <= 1 && Math.abs(slope - HA) < 0.05) pos = natural; // plain playback: exact
      else pos = this.bestShift(natural, nominal);
    }
    this.prevIn = pos;
    this.frame++;
    for (let i = 0; i < N; i++) this.acc[i]! += WINDOW[i]! * this.sample(pos + i);
    const out = this.acc.slice(0, HA);
    this.acc.copyWithin(0, HA);
    this.acc.fill(0, HA);
    return out;
  }

  /** The shift near `nominal` whose start looks most like the natural continuation of the previous frame. */
  private bestShift(natural: number, nominal: number): number {
    this.searched++;
    const L = HA; // compare the overlapping half
    let best = nominal, bestScore = -Infinity;
    for (let d = -this.search; d <= this.search; d += 2) {
      const c = nominal + d;
      let dot = 0, energy = 1e-9;
      for (let i = 0; i < L; i += 4) {
        const y = this.sample(c + i);
        dot += this.sample(natural + i) * y;
        energy += y * y;
      }
      const score = dot / Math.sqrt(energy);
      if (score > bestScore) { bestScore = score; best = c; }
    }
    return best;
  }

  read(n: number): Float32Array {
    const out = new Float32Array(n);
    let filled = 0;
    while (filled < n) {
      if (this.readyPos >= this.ready.length) { this.ready = this.next(); this.readyPos = 0; }
      const take = Math.min(n - filled, this.ready.length - this.readyPos);
      out.set(this.ready.subarray(this.readyPos, this.readyPos + take), filled);
      filled += take;
      this.readyPos += take;
    }
    return out;
  }
}

