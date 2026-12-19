import { LowPass } from "./filters";

/**
 * Beat analysis of real audio, on the device: tempo (BPM), where the first downbeat is, and how sure
 * that is. Fixed signal processing (onset envelope, autocorrelation, comb filter); no AI and nothing
 * leaves the device. Works best on music with a clear beat; for music without one (ambient, speech)
 * the confidence is low and the DJ does not try to beat-match it.
 */

export const ENV_HOP = 256;
/** Calibration of the beat confidence: ratio of the beat grid's onset energy to the median phase. */
const RATIO_NOISE = 8;
const RATIO_BEAT = 32;

/** Onset strength per hop: how much the (log) energy rises, low band weighted double (kicks). */
export function onsetEnvelope(x: Float32Array, rate: number, hop = ENV_HOP, from = 0, to = x.length): Float32Array {
  const frames = Math.max(0, Math.floor((to - from) / hop));
  const env = new Float32Array(frames);
  const lp = new LowPass(160, rate);
  let prevAll = 0, prevLow = 0;
  for (let f = 0; f < frames; f++) {
    let all = 0, low = 0;
    for (let i = from + f * hop, e = i + hop; i < e; i++) {
      const v = x[i]!;
      const l = lp.step(v);
      all += v * v;
      low += l * l;
    }
    const la = Math.log1p(all * 1000), ll = Math.log1p(low * 1000);
    env[f] = Math.max(0, la - prevAll) + 2 * Math.max(0, ll - prevLow);
    prevAll = la; prevLow = ll;
  }
  // Remove the slow trend so only rises stand out.
  const out = new Float32Array(frames);
  const w = 16;
  let sum = 0;
  for (let f = 0; f < frames; f++) {
    sum += env[f]!;
    if (f >= w) sum -= env[f - w]!;
    out[f] = Math.max(0, env[f]! - sum / Math.min(f + 1, w));
  }
  return out;
}

/** Energy of the envelope on a beat grid (linear interpolation between envelope frames). */
function combScore(env: Float32Array, framesPerBeat: number, phase: number, beats: number): number {
  let s = 0;
  for (let k = 0; k < beats; k++) {
    const p = phase + k * framesPerBeat;
    const i = Math.floor(p);
    if (i + 1 >= env.length) break;
    const f = p - i;
    s += env[i]! * (1 - f) + env[i + 1]! * f;
  }
  return s;
}

export interface TempoResult {
  bpm: number;
  /** Seconds from the start of the audio to the first downbeat (bar start) found. */
  firstBeat: number;
  /** 0–1: how clearly the beat stands out. Below ~0.35 the DJ does not beat-match. */
  confidence: number;
  /** The raw measure behind the confidence (beat grid against the median phase). */
  z?: number;
}

/** The beat grid (tempo ±2 % around `coarse`, in 0.05 BPM steps, and phase) with the most onset energy. */
function bestGrid(env: Float32Array, fps: number, coarse: number): { bpm: number; phase: number } {
  let bpm = coarse, best = -Infinity, phase = 0;
  for (let b = coarse * 0.98; b <= coarse * 1.02; b += 0.05) {
    const fpb = (60 * fps) / b;
    const beats = Math.floor(env.length / fpb) - 1;
    if (beats < 2) continue;
    for (let ph = 0; ph < fpb; ph += 0.5) {
      const s = combScore(env, fpb, ph, beats) / beats;
      if (s > best) { best = s; bpm = b; phase = ph; }
    }
  }
  return { bpm, phase };
}

/**
 * Tempo and downbeat of a piece of audio. Looks at up to `maxSec` seconds from the middle-ish (skipping
 * a quiet intro), searches 70–180 BPM, prefers tempi around 120 when two octaves fit equally well, and
 * picks the downbeat as the beat with the most bass energy every 4 beats.
 */
export function detectTempo(x: Float32Array, rate: number, maxSec = 60): TempoResult {
  const hop = ENV_HOP;
  const fps = rate / hop;
  const total = x.length;
  const from = total > rate * (maxSec + 20) ? Math.floor(rate * 10) : 0;
  const to = Math.min(total, from + Math.floor(rate * maxSec));
  const env = onsetEnvelope(x, rate, hop, from, to);
  if (env.length < fps * 4) return { bpm: 120, firstBeat: 0, confidence: 0 };
  // Autocorrelation over lags for 70–180 BPM.
  const minLag = Math.floor((60 / 180) * fps), maxLag = Math.ceil((60 / 70) * fps);
  let mean = 0;
  for (const v of env) mean += v;
  mean /= env.length;
  const ac: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < env.length; i++) s += (env[i]! - mean) * (env[i + lag]! - mean);
    ac.push(s / (env.length - lag));
  }
  // Prior: a gentle preference for 90–150 BPM (log-normal around 120), so 60 vs 120 picks 120.
  let bestLag = minLag, bestScore = -Infinity;
  ac.forEach((v, k) => {
    const lag = minLag + k;
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.6) ** 2);
    const score = v * (0.5 + prior);
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  });
  const coarse = (60 * fps) / bestLag;
  const { bpm, phase: bestPhase } = bestGrid(env, fps, coarse);
  const fpb = (60 * fps) / bpm;
  const beats = Math.floor(env.length / fpb) - 1;
  // Confidence, measured without fitting bias: find the grid on the first half, then see how much that
  // same grid stands out on the second half: its onset energy against the median over all phases of that
  // grid. A steady beat gives a large ratio (measured: 55–700 on PromptPlay exports); noise, pads and music
  // without a steady beat stay below about 5.
  const half = Math.floor(env.length / 2);
  const a = bestGrid(env.subarray(0, half), fps, coarse);
  const second = env.subarray(half);
  const fpbA = (60 * fps) / a.bpm;
  const phB = (((a.phase - half) % fpbA) + fpbA) % fpbA;
  const beatsB = Math.floor(second.length / fpbA) - 1;
  const scores: number[] = [];
  for (let ph = 0; ph < fpbA; ph += 0.5) scores.push(combScore(second, fpbA, ph, beatsB));
  const sorted = [...scores].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const on = combScore(second, fpbA, phB, beatsB);
  const ratio = on / (median + 1e-6 * (sorted.at(-1) ?? 0) + 1e-12);
  const confidence = Math.max(0, Math.min(1, (Math.log2(Math.max(1e-9, ratio)) - Math.log2(RATIO_NOISE)) / (Math.log2(RATIO_BEAT) - Math.log2(RATIO_NOISE))));
  const z = ratio;
  // Downbeat: of the 4 beat positions, the one with the most low-band onset every 4 beats.
  let down = 0, downScore = -Infinity;
  for (let k = 0; k < 4; k++) {
    const s = combScore(env, fpb * 4, bestPhase + k * fpb, Math.floor(beats / 4));
    if (s > downScore) { downScore = s; down = k; }
  }
  const beatSec = 60 / bpm;
  let first = (from / rate) + (bestPhase + down * fpb) / fps;
  // Walk back to the earliest bar start inside the audio.
  first -= Math.floor(first / (4 * beatSec)) * 4 * beatSec;
  return { bpm: Math.round(bpm * 100) / 100, firstBeat: first, confidence, z: Math.round(z * 100) / 100 };
}

/**
 * Refine where the beat grid starts when the tempo is known (the PromptPlay masters: their first bar
 * starts at 50 ms, but a decoder may add or drop a few milliseconds). Searches ±`range` seconds.
 */
export function refineFirstBeat(x: Float32Array, rate: number, bpm: number, guess: number, range = 0.08, seconds = 30): number {
  const hop = 64;
  const fps = rate / hop;
  const env = onsetEnvelope(x, rate, hop, 0, Math.min(x.length, Math.floor(rate * (guess + range + seconds))));
  const fpb = (60 * fps) / bpm;
  const beats = Math.floor((env.length - (guess + range) * fps) / fpb) - 1;
  if (beats < 4) return guess;
  let best = guess, bestScore = -Infinity;
  for (let d = -range; d <= range; d += 1 / fps) {
    const s = combScore(env, fpb, (guess + d) * fps, beats);
    if (s > bestScore) { bestScore = s; best = guess + d; }
  }
  // No clear beat (ambient): keep the known start rather than follow noise.
  const atGuess = combScore(env, fpb, guess * fps, beats);
  if (bestScore < atGuess * 1.15 + 1e-6) return guess;
  // The envelope marks the frame where energy rose; the onset itself is about half a hop earlier.
  return Math.max(0, best - hop / 2 / rate);
}
