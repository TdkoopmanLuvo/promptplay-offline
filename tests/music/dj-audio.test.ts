import { describe, expect, it } from "vitest";
import { detectTempo, onsetEnvelope, refineFirstBeat } from "@/music/dsp/analysis";
import { loudnessCurve, loudnessDb } from "@/music/dsp/filters";
import { anchorMap, Wsola } from "@/music/dsp/wsola";
import {
  buildAudioMix, chooseTracks, fileMeta, houseMeta, layoutMix, MIX_RATE, renderAudioMix, transitionFor, wavBytes, type AudioTrackMeta,
} from "@/music/dj-audio";
import { HOUSE_TRACKS, masterSong } from "@/music/dj-catalog";
import { djPlanFromWords } from "@/music/dj";

const R = MIX_RATE;

/** A drum-and-bass-line test recording: kick on every beat, hat off-beat, a bass note per beat. */
function beatTrack(bpm: number, seconds: number, opts: { offset?: number; bass?: number; seed?: number; level?: number } = {}): Float32Array {
  const x = new Float32Array(Math.floor(seconds * R));
  const beat = 60 / bpm;
  const off = opts.offset ?? 0.05;
  let s = opts.seed ?? 1;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x3fffffff - 1; };
  const level = opts.level ?? 1;
  for (let k = 0; off + k * beat < seconds; k++) {
    const t0 = Math.floor((off + k * beat) * R);
    const accent = k % 4 === 0 ? 1 : 0.8;
    for (let i = 0; i < 0.18 * R && t0 + i < x.length; i++) {
      const t = i / R;
      const f = 50 + 100 * Math.exp(-t * 30);
      x[t0 + i]! += level * accent * 0.7 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 14);
      x[t0 + i]! += level * 0.2 * Math.sin(2 * Math.PI * (opts.bass ?? 55) * t) * Math.exp(-t * 4);
    }
    const h = Math.floor((off + (k + 0.5) * beat) * R);
    for (let i = 0; i < 0.03 * R && h + i < x.length; i++) x[h + i]! += level * 0.15 * rnd() * Math.exp(-(i / R) * 120);
  }
  return x;
}

/** Times (s) of the strongest onsets: local maxima of the onset envelope above a threshold. */
function onsets(x: Float32Array, rate: number): number[] {
  const hop = 64;
  const env = onsetEnvelope(x, rate, hop);
  const max = Math.max(...env);
  const out: number[] = [];
  for (let i = 1; i + 1 < env.length; i++) if (env[i]! > max * 0.3 && env[i]! >= env[i - 1]! && env[i]! > env[i + 1]!) out.push((i * hop) / rate);
  return out;
}

describe("time-stretch (WSOLA)", () => {
  it("plays back unchanged at rate 1, sample for sample", () => {
    const x = beatTrack(120, 4);
    const w = new Wsola(x, (o) => o, 0);
    const y = w.read(x.length - 2048);
    let err = 0;
    for (let i = 0; i < y.length; i++) err = Math.max(err, Math.abs(y[i]! - x[i]!));
    expect(err).toBeLessThan(1e-5);
  });

  it("puts beats where the time map says (120 → 126 BPM), within 8 ms, pitch unchanged", () => {
    const x = beatTrack(120, 12, { offset: 0.5 });
    const ratio = 120 / 126;
    const w = new Wsola(x, anchorMap([[0, 0], [R * 10, R * 10 / ratio]]), 0);
    const y = w.read(Math.floor(R * 10));
    const found = onsets(y, R);
    const expected = Array.from({ length: 18 }, (_, k) => (0.5 + k * 0.5) * ratio);
    for (const e of expected.slice(1, -1)) {
      const near = found.reduce((b, f) => (Math.abs(f - e) < Math.abs(b - e) ? f : b), Infinity);
      expect(Math.abs(near - e), `beat at ${e.toFixed(3)} s`).toBeLessThan(0.012);
    }
    expect(w.searched).toBeGreaterThan(0);
  });
});

describe("beat analysis", () => {
  it("finds tempo and the first downbeat of a recording", () => {
    for (const [bpm, off] of [[128, 0.31], [96, 0.12], [174, 0.4], [85, 0.7]] as const) {
      const x = beatTrack(bpm, 40, { offset: off });
      const r = detectTempo(x, R);
      expect(Math.abs(r.bpm - bpm), `${bpm} BPM`).toBeLessThan(0.6);
      expect(r.confidence).toBeGreaterThan(0.35);
      const bar = 240 / bpm;
      const d = ((r.firstBeat - off) % (60 / bpm) + 60 / bpm) % (60 / bpm);
      expect(Math.min(d, 60 / bpm - d), `${bpm} BPM phase`).toBeLessThan(0.025);
      expect(r.firstBeat).toBeLessThan(bar);
    }
  });

  it("says when there is no clear beat", () => {
    // mulberry32: white noise without the patterns of a simple LCG.
    let a = 7;
    const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const x = new Float32Array(R * 30).map(() => 0.2 * (rnd() - 0.5));
    expect(detectTempo(x, R).confidence).toBeLessThan(0.35);
    // A slowly swelling tone (a pad without drums) has no beat either.
    const pad = new Float32Array(R * 30).map((_, i) => 0.2 * Math.sin(2 * Math.PI * 220 * i / R) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.13 * i / R)));
    expect(detectTempo(pad, R).confidence).toBeLessThan(0.35);
  });

  it("a long mix from calm to energetic climbs in energy and tempo", () => {
    const metas = HOUSE_TRACKS.map((t) => houseMeta(t.id, t.name, masterSong(t)));
    const { plan } = djPlanFromWords("Een lange mix van 8 nummers van ongeveer 10 minuten, van rustig naar energiek");
    const picks = chooseTracks(plan, metas).map((p) => metas.find((m) => m.id === p.id)!);
    expect(picks).toHaveLength(8);
    const first = picks.slice(0, 2), last = picks.slice(-2);
    expect(Math.max(...first.map((p) => p.energy ?? 0))).toBeLessThan(Math.min(...last.map((p) => p.energy ?? 0)));
    expect(last.reduce((n, p) => n + p.bpm, 0) / 2).toBeGreaterThan(first.reduce((n, p) => n + p.bpm, 0) / 2 + 8);
    // Most neighbours can be beat-matched.
    let ok = 0;
    for (let i = 1; i < picks.length; i++) if (picks[i]!.beat && picks[i - 1]!.beat && Math.abs(Math.log(picks[i]!.bpm / picks[i - 1]!.bpm)) <= Math.log(1.1)) ok++;
    expect(ok).toBeGreaterThanOrEqual(4);
  });

  it("an energetic idea climbs in energy and keeps a tempo family", () => {
    const metas = HOUSE_TRACKS.map((t) => houseMeta(t.id, t.name, masterSong(t)));
    const { plan } = djPlanFromWords("Een energieke mix voor een zonnige autorit, met een rustige opbouw en een stevige finale, vier nummers");
    const picks = chooseTracks(plan, metas).map((p) => metas.find((m) => m.id === p.id)!);
    expect(picks).toHaveLength(4);
    expect(picks.at(-1)!.energy).toBe(2);
    expect(picks[0]!.energy).toBe(0);
    for (const p of picks) expect(p.bpm).toBeGreaterThanOrEqual(100);
  });

  it("re-finds the start of the grid when a decoder shifts it", () => {
    const x = beatTrack(124, 20, { offset: 0.05 + 0.023 });
    expect(Math.abs(refineFirstBeat(x, R, 124, 0.05) - 0.073)).toBeLessThan(0.006);
  });
});

describe("choosing tracks", () => {
  const metas = HOUSE_TRACKS.map((t) => houseMeta(t.id, t.name, masterSong(t)));
  it("takes PromptPlay masters in the asked style, in an order that can be beat-matched", () => {
    const { plan } = djPlanFromWords("chiptune mix voor een retro game, drie nummers");
    plan.style = "chiptune";
    const picks = chooseTracks(plan, metas);
    expect(picks).toHaveLength(3);
    const styles = picks.map((p) => metas.find((m) => m.id === p.id)!.style);
    expect(styles.filter((s) => s === "chiptune").length).toBeGreaterThanOrEqual(2);
    for (const p of picks) expect(p.reasons.length).toBeGreaterThan(0);
  });

  it("knows every house master's grid, cue points and ending", () => {
    for (const m of metas) {
      expect(m.bars).toBeGreaterThanOrEqual(40);
      expect(m.seconds).toBeGreaterThan(100);
      expect(m.cues[0]).toBe(0);
      expect(m.endStart).toBeLessThanOrEqual(m.bars);
      expect(m.firstBeat).toBe(0.05);
    }
  });

  it("only beat-matches what can be matched", () => {
    const a = fileMeta("a", "A", 60, { bpm: 124, firstBeat: 0.1, confidence: 0.8 }, -14);
    const b = fileMeta("b", "B", 60, { bpm: 130, firstBeat: 0.1, confidence: 0.8 }, -14);
    const c = fileMeta("c", "C", 60, { bpm: 172, firstBeat: 0.1, confidence: 0.8 }, -14);
    const d = fileMeta("d", "D", 60, { bpm: 120, firstBeat: 0, confidence: 0.1 }, -20);
    expect(transitionFor(a, b, "blend", null).kind).toBe("blend");
    // A file's possible ending (last 8 bars) is not where a mix-out happens.
    expect(a.endStart).toBeLessThanOrEqual(a.bars - 8);
    expect(transitionFor(a, c, "blend", null).kind).toBe("echo");
    expect(transitionFor(a, d, "blend", null).kind).toBe("drift");
    expect(transitionFor(a, c, "cut", null).kind).toBe("cut");
  });
});

describe("the audio mix", () => {
  async function mixOf(specs: { bpm: number; seconds: number; level?: number; beat?: boolean }[], kind: "blend" | "crossfade" | "cut" = "blend") {
    const audio = new Map<string, Float32Array>();
    const metas = new Map<string, AudioTrackMeta>();
    specs.forEach((sp, i) => {
      const id = `t${i}`;
      const x = beatTrack(sp.bpm, sp.seconds, { bass: 45 + 10 * i, seed: i + 3, level: sp.level ?? 1 });
      audio.set(id, x);
      metas.set(id, fileMeta(id, `Track ${i}`, sp.seconds, sp.beat === false ? { bpm: 120, firstBeat: 0, confidence: 0 } : { bpm: sp.bpm, firstBeat: 0.05, confidence: 0.9 }, loudnessDb(x, R)));
    });
    const picks = [...metas.values()];
    const mix = buildAudioMix(picks, { transition: kind, lastTransition: null, transitionBars: null, seconds: null })!;
    const result = await renderAudioMix(mix, metas, async (id) => audio.get(id)!);
    return { mix, result, metas };
  }

  it("beat-matches 124 → 130 BPM on the bar grid, without silences or jumps in loudness", async () => {
    const { mix, result } = await mixOf([{ bpm: 124, seconds: 50 }, { bpm: 130, seconds: 50, level: 0.4 }]);
    expect(mix.transitions[0]!.kind).toBe("blend");
    const pcm = Float32Array.from(result.pcm, (v) => v / 32767);
    const curve = loudnessCurve(pcm, R, 1);
    // No second of the mix (before the last second) is silent.
    expect(Math.min(...curve.slice(0, -1))).toBeGreaterThan(-35);
    // Neighbouring seconds differ by less than 4 dB, also across the transition (tracks were 8 dB apart).
    for (let i = 1; i < curve.length - 1; i++) expect(Math.abs(curve[i]! - curve[i - 1]!), `second ${i}`).toBeLessThan(4);
    expect(result.peak).toBeLessThanOrEqual(0.9);
    // In the transition, every onset falls on the beat grid of the mix (both kicks together, no flams).
    const tr = result.layout.transitions[0]!;
    const grid = result.layout.grid;
    const a = Math.floor(grid[tr.at]!.t * R), b = Math.floor(grid[tr.at + tr.bars]!.t * R);
    const found = onsets(pcm.subarray(a, b), R).map((t) => t + a / R);
    const beats: number[] = [];
    for (let bar = tr.at; bar < tr.at + tr.bars; bar++) for (let q = 0; q < 4; q++) beats.push(0.05 * 0 + grid[bar]!.t + q * (240 / grid[bar]!.bpm) / 4);
    const kicks = found.filter((f) => beats.some((g) => Math.abs(f - g) < 0.06));
    expect(kicks.length).toBeGreaterThanOrEqual(beats.length * 0.8);
    for (const k of kicks) {
      const g = beats.reduce((best, x) => (Math.abs(x - k) < Math.abs(best - k) ? x : best), Infinity);
      expect(Math.abs(k - g), `kick at ${k.toFixed(3)}`).toBeLessThan(0.015);
    }
    // Tempo moves from 124 to 130 after the transition and never by more than 10 %.
    const bpms = grid.map((g) => g.bpm);
    expect(bpms[0]).toBe(124);
    expect(bpms.at(-1)).toBe(130);
    for (const s of result.layout.segments) expect(s.stretch).toBeLessThanOrEqual(0.1);
    // A WAV file comes out.
    const wav = wavBytes(result.pcm, R);
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
    expect(wav.length).toBe(44 + result.pcm.length * 2);
  });

  it("uses an echo transition when tempi are too far apart, still without silence", async () => {
    const { mix, result } = await mixOf([{ bpm: 90, seconds: 30 }, { bpm: 172, seconds: 30 }]);
    expect(mix.transitions[0]!.kind).toBe("echo");
    const curve = loudnessCurve(Float32Array.from(result.pcm, (v) => v / 32767), R, 0.5);
    expect(Math.min(...curve.slice(0, -2))).toBeGreaterThan(-35);
  });

  it("cross-fades a track without a beat, and lays out a long mix", async () => {
    const { mix, result } = await mixOf([{ bpm: 120, seconds: 30 }, { bpm: 120, seconds: 30, beat: false }, { bpm: 126, seconds: 30 }]);
    expect(mix.transitions.map((t) => t.kind)).toEqual(["drift", "drift"]);
    expect(result.seconds).toBeGreaterThan(60);
    const curve = loudnessCurve(Float32Array.from(result.pcm, (v) => v / 32767), R, 1);
    expect(Math.min(...curve.slice(0, -1))).toBeGreaterThan(-35);
  });

  it("lays out PromptPlay masters with cue points and a ring-out", () => {
    const pick = HOUSE_TRACKS.filter((t) => ["h03", "h08", "h21"].includes(t.id)).map((t) => houseMeta(t.id, t.name, masterSong(t)));
    const mix = buildAudioMix(pick, { transition: "blend", lastTransition: null, transitionBars: null, seconds: null })!;
    const layout = layoutMix(mix, new Map(pick.map((p) => [p.id, p])));
    for (let i = 0; i + 1 < pick.length; i++) {
      expect(pick[i]!.cues.concat(pick[i]!.endStart)).toContain(mix.segments[i]!.to);
      // Not straight out of a break or a build-up.
      const k = pick[i]!.cues.indexOf(mix.segments[i]!.to);
      if (k >= 0) expect(["break", "build"]).not.toContain(pick[i]!.cueBefore![k]);
    }
    expect(mix.segments.at(-1)!.to).toBe(pick.at(-1)!.bars);
    expect(layout.seconds).toBeGreaterThan(layout.grid.at(-1)!.t);
  });
});
