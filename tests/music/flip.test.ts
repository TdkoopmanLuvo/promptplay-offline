import { describe, expect, it } from "vitest";
import { analyseRiff, detectKey, flipPlan, flipSong, foldTempo, loopRiff, mixFlip, wholeBars, type RiffInfo } from "@/music/flip";
import { barSeconds, songSeconds } from "@/music/song";

const RATE = 22_050;
const tone = (midi: number, sec: number, rate = RATE) => {
  const f = 440 * 2 ** ((midi - 69) / 12);
  return Float32Array.from({ length: Math.round(sec * rate) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * f * i) / rate));
};
const add = (...xs: Float32Array[]) => { const o = new Float32Array(Math.max(...xs.map((x) => x.length))); for (const x of xs) x.forEach((v, i) => { o[i]! += v; }); return o; };
const concat = (...xs: Float32Array[]) => { const o = new Float32Array(xs.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of xs) { o.set(x, p); p += x.length; } return o; };
/** A plucked riff with a clear beat: short decaying notes on every beat. */
function pluckRiff(bpm: number, beats: number, notes: number[], rate = RATE): Float32Array {
  const beat = Math.round((60 / bpm) * rate);
  const out = new Float32Array(beat * beats);
  for (let b = 0; b < beats; b++) {
    const f = 440 * 2 ** ((notes[b % notes.length]! - 69) / 12);
    for (let i = 0; i < beat; i++) out[b * beat + i] = 0.6 * Math.exp(-i / (0.08 * rate)) * Math.sin((2 * Math.PI * f * i) / rate) * (b % 4 === 0 ? 1 : 0.6);
  }
  return out;
}

describe("Flip: tempo, bars and plan", () => {
  it("folds a tempo to the octave nearest the target (double time for drum & bass)", () => {
    expect(foldTempo(87, 172)).toBe(174);
    expect(foldTempo(128, 124)).toBe(128);
    expect(foldTempo(180, 90)).toBe(90);
  });
  it("rounds to 1, 2, 4 or 8 bars", () => {
    expect(wholeBars(0.3)).toBe(1);
    expect(wholeBars(2.6)).toBe(2);
    expect(wholeBars(3.1)).toBe(4);
    expect(wholeBars(30)).toBe(8);
  });
  it("keeps a riff near the style's tempo, moves a slower one at most ~10 %, and cuts on whole bars", () => {
    expect(flipPlan({ bpm: 100, start: 0, seconds: 12, root: 4, color: "dark" }, "dance").bpm).toBe(112);
    const riff: RiffInfo = { bpm: 126, start: 0.2, seconds: 9, root: 9, color: "dark" };
    const p = flipPlan(riff, "dance");
    expect(p.bpm).toBe(124);
    expect(p.riffBars).toBe(4); // 9 s at 126 BPM = 4.7 bars → 4 whole bars
    expect(p.useSeconds).toBeCloseTo((4 * 240) / 126, 6);
    expect(p.stretch).toBeCloseTo(126 / 124, 6);
    expect(p.bars % p.riffBars).toBe(0);
  });
  it("runs a slow riff double time in drum & bass, and stretches a tempo outside the style's range", () => {
    const dnb = flipPlan({ bpm: 86, start: 0, seconds: 12, root: 0, color: "bright" }, "dnb");
    expect(dnb.bpm).toBe(172);
    expect(dnb.stretch).toBeCloseTo(1, 6);
    expect(flipPlan({ bpm: 100, start: 0, seconds: 12, root: 4, color: "dark" }, "dnb").bpm).toBe(180); // 200 eased toward 172
    const lofi = flipPlan({ bpm: 120, start: 0, seconds: 8, root: 0, color: "bright" }, "lofi");
    expect(lofi.bpm).toBe(67); // 120 → 60, eased ~12 % toward lo-fi's 78 and into its range
    expect(lofi.stretch).toBeCloseTo(60 / 67, 6);
  });
  it("without a clear beat, fits the riff to the bar count that needs the least stretching", () => {
    const p = flipPlan({ bpm: null, start: 0, seconds: 7.2, root: 2, color: "dark" }, "dance");
    expect(p.bpm).toBe(124);
    expect(p.riffBars).toBe(4); // 7.2 s ≈ 3.7 bars at 124
    expect(p.stretch).toBeGreaterThan(0.85);
    expect(p.stretch).toBeLessThan(1.15);
  });
  it("makes a valid arrangement of the planned length, without melody", () => {
    const p = flipPlan({ bpm: 124, start: 0, seconds: 8, root: 5, color: "bright" }, "dance", 30);
    const song = flipSong(p);
    expect(song.parts!.reduce((n, x) => n + x.bars, 0)).toBe(p.bars);
    expect(song.parts!.every((x) => x.mix!.melody === 0)).toBe(true);
    expect(songSeconds(song)).toBeCloseTo(p.bars * barSeconds({ bpm: p.bpm }) + 2, 0); // + the closing chord
    expect(song.music).toMatchObject({ style: "dance", bpm: 124, root: 5, color: "bright" });
  });
});

describe("Flip: key", () => {
  it("finds A minor from an A minor arpeggio and C major from a C major one", () => {
    const am = concat(...[57, 60, 64, 69, 64, 60, 57, 52].map((m) => tone(m, 0.4)));
    expect(detectKey(am, RATE)).toMatchObject({ root: 9, color: "dark" });
    const c = concat(...[48, 52, 55, 60, 64, 67, 72, 67, 64, 60, 55, 52].map((m) => tone(m, 0.4)));
    expect(detectKey(c, RATE)).toMatchObject({ root: 0, color: "bright" });
  });
});

describe("Flip: audio", () => {
  it("finds the tempo of a plucked riff with a beat", () => {
    const riff = pluckRiff(120, 32, [57, 60, 64, 60]);
    const info = analyseRiff(riff, RATE);
    expect(info.bpm).not.toBeNull();
    expect(Math.abs(info.bpm! - 120)).toBeLessThan(2);
  });
  it("loops the stretched riff exactly on bar lengths", () => {
    const x = add(tone(57, 7.5), tone(64, 7.5));
    const plan = { bpm: 128, riffBars: 4, bars: 16, useSeconds: 7.5 };
    const out = loopRiff(x, RATE, { start: 0 }, plan);
    const pass = Math.round(4 * barSeconds({ bpm: 128 }) * RATE);
    expect(out.length).toBe(pass * 4);
    expect(Math.abs(out[0]!)).toBeLessThan(1e-3); // faded in at the seam
    let energy = 0; for (let i = Math.floor(pass / 4); i < Math.floor(pass / 2); i++) energy += out[i]! ** 2;
    expect(energy).toBeGreaterThan(1); // the riff is there
  });
  it("mixes with the riff in front, ducks the beat, and stays under 0 dBFS", () => {
    const beat = Float32Array.from({ length: RATE * 2 }, (_, i) => 0.5 * Math.sin(i / 7));
    const riff = new Float32Array(RATE * 2); riff.fill(0.6, RATE, RATE * 2);
    const out = mixFlip(beat, riff, RATE, 0);
    expect(Math.max(...Array.from(out, Math.abs))).toBeLessThanOrEqual(0.8901);
    expect(out.length).toBe(RATE * 2);
  });
});
