import { detectTempo, ENV_HOP, onsetEnvelope } from "./dsp/analysis";
import { anchorMap, Wsola } from "./dsp/wsola";
import { barSeconds, type Song } from "./song";
import { STYLE_INFO, type MusicStyle } from "./settings";

/**
 * Flip (8 Dec 2026): a maker's own riff in a new rhythm. "Het lied bestaat al en je gooit er een ander ritme
 * in" — the riff stays, PromptPlay puts a new beat, bass and chords under it, on the riff's own key and with
 * its bars locked to the beat. Everything here runs on the device; no audio leaves it.
 *
 * Steps: estimate the riff's tempo and key → choose the target tempo (keep the riff's own tempo when it fits
 * the style, else stretch it with WSOLA to whole bars) → loop it over a short arrangement in the chosen style
 * → mix. The beat leaves the melody out: the riff is the melody.
 */

/** Styles a riff can be flipped into (the electronic and rhythmic ones of Muziek maken). */
export const FLIP_STYLES = ["dance", "techno", "dnb", "hiphop", "lofi", "synthwave"] as const;
export type FlipStyle = (typeof FLIP_STYLES)[number];
export const FLIP_LABEL: Record<FlipStyle, string> = { dance: "Club", techno: "Techno", dnb: "Drum & bass", hiphop: "Hiphop", lofi: "Lo-fi", synthwave: "Synthwave" };

/** A riff: at least 2 and at most 30 seconds are used. */
export const FLIP_MIN_SEC = 2;
export const FLIP_MAX_SEC = 30;
/** How far a riff may be sped up or slowed down without sounding wrong. */
export const STRETCH_LIMIT: [number, number] = [0.8, 1.25];
/**
 * When the riff's tempo is trusted. The DJ's confidence is calibrated on full tracks with drums; a riff on its
 * own (guitar, keys) has softer beats: a solo guitar riff at 100 BPM got confidence 0 with the right tempo.
 * So the riff's own repetition at that beat (beatStrength) counts too. Below both, it is fitted to whole bars.
 */
export const TEMPO_TRUST = 0.35;
export const TEMPO_TRUST_BEAT = 3; // measured: solo guitar riff 4.8 at its tempo, 2.3 at a wrong one

/**
 * How clearly the riff repeats at the beat of `bpm`: the autocorrelation of its onset envelope at one beat
 * (and two) against the median over lags from a third of a beat to three beats. 1 = no beat; a plucked
 * riff on the beat scores well above 1.5.
 */
export function beatStrength(x: Float32Array, rate: number, bpm: number): number {
  const env = onsetEnvelope(x, rate);
  const fps = rate / ENV_HOP;
  const n = env.length;
  if (n < 16) return 0;
  const mean = env.reduce((a, v) => a + v, 0) / n;
  const d = Float32Array.from(env, (v) => v - mean);
  const ac = (lag: number) => { const l = Math.round(lag); let s = 0; for (let i = 0; i + l < n; i++) s += d[i]! * d[i + l]!; return s / Math.max(1, n - l); };
  const beat = (60 * fps) / bpm;
  const lags: number[] = [];
  for (let l = Math.max(1, Math.round(beat / 3)); l <= Math.min(n / 2, beat * 3); l++) lags.push(ac(l));
  if (lags.length < 4) return 0;
  const sorted = [...lags].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const spread = Math.max(1e-9, sorted[Math.floor(sorted.length * 0.9)]! - median);
  const at = Math.max(ac(beat - 1), ac(beat), ac(beat + 1), ac(2 * beat - 1), ac(2 * beat), ac(2 * beat + 1));
  return 1 + Math.max(0, (at - median) / spread);
}

export interface RiffInfo {
  /** Tempo found, or null when there is no clear beat (a riff without drums often has none). */
  bpm: number | null;
  /** Seconds to the first downbeat found (0 when no beat). */
  start: number;
  /** Seconds of riff used (from `start`). */
  seconds: number;
  /** Key: semitones above C, and minor ("dark") or major ("bright"). */
  root: number;
  color: "bright" | "dark";
}

export interface FlipPlan {
  style: FlipStyle;
  /** Tempo of the flip. */
  bpm: number;
  /** Bars one pass of the riff fills (1, 2, 4 or 8). */
  riffBars: number;
  /** Output length / input length of the riff (1 = untouched). */
  stretch: number;
  /** Seconds of the riff (from its start) that make up one pass. */
  useSeconds: number;
  /** Bars of the whole flip. */
  bars: number;
  root: number;
  color: "bright" | "dark";
}

/** The tempo octave (×2, ÷2 …) of `bpm` closest to `target`: a riff at 87 BPM runs "double time" at 174. */
export function foldTempo(bpm: number, target: number): number {
  let b = bpm;
  while (b < target / Math.SQRT2) b *= 2;
  while (b > target * Math.SQRT2) b /= 2;
  return b;
}

const POW2 = [1, 2, 4, 8] as const;
/** The number of bars (1, 2, 4 or 8) closest to `bars`, on a log scale. */
export function wholeBars(bars: number): number {
  let best: number = POW2[0], err = Infinity;
  for (const p of POW2) { const e = Math.abs(Math.log2(Math.max(0.01, bars) / p)); if (e < err) { err = e; best = p; } }
  return best;
}

/**
 * The plan for a flip. With a trusted tempo the riff (or its double or half) moves toward the style's tempo by
 * at most ~10 %, within the style's range; without one it is fitted to whole bars at the style's tempo. The riff then fills a whole number of bars (1, 2, 4 or 8) so it loops on the beat.
 */
export function flipPlan(riff: RiffInfo, style: FlipStyle, targetSeconds = 30): FlipPlan {
  const info = STYLE_INFO[style];
  const base = info.bpm[1];
  let bpm = base, riffBars: number, useSeconds: number;
  if (riff.bpm !== null) {
    // Move toward the style's own tempo, but change the riff's speed by at most ~10 %: a club flip of a
    // 100 BPM riff runs at 112, not at 100 (too slow for club) or 124 (the riff would sound rushed).
    const folded = foldTempo(riff.bpm, base);
    const near = Math.min(Math.max(base, folded * 0.9), folded * 1.12);
    const clamped = Math.min(Math.max(near, info.range[0]), info.range[1]);
    bpm = Math.round(Math.abs(Math.log(clamped / folded)) <= Math.log(1.25) ? clamped : base); // whole BPM: the beat uses the same
    // Whole bars of the riff at its own tempo (in the octave nearest the flip): cut there, so it loops on the beat.
    const own = foldTempo(riff.bpm, bpm);
    const natural = (riff.seconds * own) / 240;
    riffBars = [...POW2].reverse().find((p) => p <= natural + 0.05) ?? 1;
    useSeconds = Math.min(riff.seconds, (riffBars * 240) / own);
  } else {
    // No clear beat: the riff as recorded becomes 1, 2, 4 or 8 bars, whichever needs the least stretching.
    const barSec = barSeconds({ bpm });
    riffBars = wholeBars(riff.seconds / barSec);
    useSeconds = riff.seconds;
  }
  const barSec = barSeconds({ bpm });
  const stretch = (riffBars * barSec) / useSeconds;
  const bars = Math.max(riffBars * 2, Math.min(64, Math.round(targetSeconds / barSec / riffBars) * riffBars));
  return { style, bpm, riffBars, stretch, useSeconds, bars, root: riff.root, color: riff.color };
}

/** A short arrangement: 4 bars intro, a build, then the full beat; no melody (the riff is the melody). */
export function flipSong(plan: FlipPlan, seed = 1): Song {
  const intro = Math.min(4, Math.max(1, plan.bars / 4));
  const build = Math.min(4, Math.max(1, plan.bars / 4));
  const rest = Math.max(1, plan.bars - intro - build);
  const parts: NonNullable<Song["parts"]> = [
    { kind: "intro", bars: intro, mix: { drums: 1, bass: 1, chords: 1, melody: 0 } },
    { kind: "build", bars: build, mix: { drums: 2, bass: 2, chords: 1, melody: 0 } },
  ];
  for (let left = rest; left > 0; left -= 16) parts.push({ kind: "chorus", bars: Math.min(16, left), mix: { drums: 3, bass: 3, chords: 1, melody: 0 } });
  return {
    v: 1,
    music: { v: 1, style: plan.style, bpm: plan.bpm, seed, energy: 2, color: plan.color, root: plan.root },
    form: "build_drop",
    parts,
  };
}

/* ── Key ─────────────────────────────────────────────────────────────────────────────────────────────── */

// Krumhansl–Kessler key profiles.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function corr(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length, mb = b.reduce((s, v) => s + v, 0) / b.length;
  let n = 0, da = 0, dbb = 0;
  for (let i = 0; i < a.length; i++) { n += (a[i]! - ma) * (b[i]! - mb); da += (a[i]! - ma) ** 2; dbb += (b[i]! - mb) ** 2; }
  return n / Math.sqrt(da * dbb || 1);
}

/** Energy per pitch class (C = 0), from Goertzel filters on the notes E2–B5, over frames of ~93 ms. */
export function chroma(x: Float32Array, rate: number, maxSec = 20): number[] {
  const out = new Array<number>(12).fill(0);
  const N = 4096, hopFrames = Math.max(1, Math.floor((Math.min(x.length, maxSec * rate)) / N / 40));
  for (let f = 0; (f + 1) * N <= Math.min(x.length, maxSec * rate); f += hopFrames) {
    const off = f * N;
    for (let midi = 40; midi <= 83; midi++) {
      const freq = 440 * 2 ** ((midi - 69) / 12);
      const w = (2 * Math.PI * freq) / rate, c = 2 * Math.cos(w);
      let s1 = 0, s2 = 0;
      for (let i = 0; i < N; i++) { const s = x[off + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)) + c * s1 - s2; s2 = s1; s1 = s; }
      out[midi % 12]! += Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2));
    }
  }
  return out;
}

/** The key that fits the riff's notes best (Krumhansl–Schmuckler). */
export function detectKey(x: Float32Array, rate: number): { root: number; color: "bright" | "dark"; fit: number } {
  const c = chroma(x, rate);
  let best = { root: 0, color: "dark" as "bright" | "dark", fit: -Infinity };
  for (let r = 0; r < 12; r++) {
    const rot = c.slice(r).concat(c.slice(0, r));
    const maj = corr(rot, MAJOR), min = corr(rot, MINOR);
    if (maj > best.fit) best = { root: r, color: "bright", fit: maj };
    if (min > best.fit) best = { root: r, color: "dark", fit: min };
  }
  return best;
}

/** Tempo, downbeat and key of a riff (mono samples). */
export function analyseRiff(x: Float32Array, rate: number): RiffInfo {
  const total = x.length / rate;
  const t = total >= 4 ? detectTempo(x, rate, FLIP_MAX_SEC) : { bpm: 0, firstBeat: 0, confidence: 0 };
  const trusted = t.bpm >= 60 && t.bpm <= 200 && (t.confidence >= TEMPO_TRUST || beatStrength(x, rate, t.bpm) >= TEMPO_TRUST_BEAT);
  const start = trusted ? Math.max(0, Math.min(t.firstBeat, total - FLIP_MIN_SEC)) : 0;
  const key = detectKey(x, rate);
  return { bpm: trusted ? Math.round(t.bpm * 10) / 10 : null, start, seconds: Math.min(FLIP_MAX_SEC, total - start), root: key.root, color: key.color };
}

/* ── Audio ───────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The riff stretched to exactly `riffBars` bars and looped `bars / riffBars` times, with short fades at the
 * loop seams (no clicks). WSOLA keeps the pitch.
 */
export function loopRiff(x: Float32Array, rate: number, riff: Pick<RiffInfo, "start">, plan: Pick<FlipPlan, "bpm" | "riffBars" | "bars" | "useSeconds">): Float32Array {
  const from = Math.round(riff.start * rate), len = Math.round(plan.useSeconds * rate);
  const src = x.subarray(from, from + len);
  const passLen = Math.round(plan.riffBars * barSeconds({ bpm: plan.bpm }) * rate);
  const pass = new Wsola(src, anchorMap([[0, 0], [passLen, src.length]]), 0).read(passLen);
  const fade = Math.min(Math.round(0.006 * rate), Math.floor(passLen / 4));
  for (let i = 0; i < fade; i++) { const g = i / fade; pass[i]! *= g; pass[passLen - 1 - i]! *= g; }
  const passes = Math.max(1, Math.round(plan.bars / plan.riffBars));
  const out = new Float32Array(passLen * passes);
  for (let p = 0; p < passes; p++) out.set(pass, p * passLen);
  return out;
}

/**
 * Riff over beat: the beat ducks a little where the riff is loud (an envelope follower, 10 ms attack,
 * 150 ms release), so the riff stays in front. Peak brought to -1 dBFS.
 */
export function mixFlip(beat: Float32Array, riff: Float32Array, rate: number, lead = 0.05, riffGain = 1, beatGain = 0.8): Float32Array {
  const offset = Math.round(lead * rate);
  const out = new Float32Array(Math.max(beat.length, riff.length + offset));
  const att = Math.exp(-1 / (0.01 * rate)), rel = Math.exp(-1 / (0.15 * rate));
  let env = 0;
  for (let i = 0; i < out.length; i++) {
    const r = (riff[i - offset] ?? 0) * riffGain;
    const a = Math.abs(r);
    env = a > env ? att * env + (1 - att) * a : rel * env + (1 - rel) * a;
    const duck = 1 - Math.min(0.35, env * 0.8);
    out[i] = (beat[i] ?? 0) * beatGain * duck + r;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) { const g = 0.89 / peak; for (let i = 0; i < out.length; i++) out[i]! *= g; }
  return out;
}
