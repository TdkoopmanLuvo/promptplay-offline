import type { ClipTimeline, Hit } from "./clip";
import type { AudioLayout } from "./dj-audio";
import { LowPass } from "./dsp/filters";
import type { SectionKind } from "./song";

/**
 * The picture of a music video on an audio DJ mix follows the sound itself: the kicks, snares, bass and
 * melody it reacts to are found in the finished mix (onsets per frequency band), not in note lists. The
 * parts (intro, chorus, …) come from the PromptPlay masters' structure placed on the mix's bar grid; for
 * the maker's own files only the track name is known. Pure, so tests can check it.
 */

const HOP = 512;

interface Band { env: Float32Array; level: Float32Array }

/** Onset envelope and level per hop for the low (<150 Hz), mid (300–3000 Hz) and high (>3000 Hz) band. */
function bands(pcm: Int16Array, rate: number): { low: Band; mid: Band; high: Band; frames: number } {
  const frames = Math.floor(pcm.length / HOP);
  const make = (): Band => ({ env: new Float32Array(frames), level: new Float32Array(frames) });
  const low = make(), mid = make(), high = make();
  const lp150 = new LowPass(150, rate), lp300 = new LowPass(300, rate), lp3k = new LowPass(3000, rate);
  const prev = [0, 0, 0];
  for (let f = 0; f < frames; f++) {
    let l = 0, m = 0, h = 0;
    for (let i = f * HOP, e = i + HOP; i < e; i++) {
      const x = pcm[i]! / 32768;
      const a = lp150.step(x), b = lp300.step(x), c = lp3k.step(x);
      l += a * a; m += (c - b) ** 2; h += (x - c) ** 2;
    }
    const v = [l, m, h].map((e) => Math.log1p((e / HOP) * 1e4));
    [low, mid, high].forEach((band, k) => {
      band.level[f] = Math.sqrt([l, m, h][k]! / HOP);
      band.env[f] = Math.max(0, v[k]! - prev[k]!);
      prev[k] = v[k]!;
    });
  }
  return { low, mid, high, frames };
}

/** Local peaks of an onset envelope that stand out from their surroundings, at least `gapSec` apart. */
function peaks(env: Float32Array, rate: number, gapSec: number): { t: number; v: number }[] {
  const out: { t: number; v: number }[] = [];
  const w = 20;
  let max = 0;
  for (const v of env) max = Math.max(max, v);
  if (max <= 0) return out;
  const gap = Math.round((gapSec * rate) / HOP);
  let last = -gap;
  for (let i = 1; i + 1 < env.length; i++) {
    const v = env[i]!;
    if (v < env[i - 1]! || v <= env[i + 1]!) continue;
    let mean = 0;
    for (let k = Math.max(0, i - w); k < Math.min(env.length, i + w); k++) mean += env[k]!;
    mean /= Math.min(env.length, i + w) - Math.max(0, i - w);
    if (v < 0.15 * max || v < 1.6 * mean || i - last < gap) continue;
    out.push({ t: (i * HOP) / rate, v: Math.min(1, v / max * 1.6) });
    last = i;
  }
  return out;
}

export function audioMixTimeline(pcm: Int16Array, rate: number, layout: AudioLayout): ClipTimeline {
  const seconds = pcm.length / rate;
  const b = bands(pcm, rate);
  const hits: Hit[] = [];
  for (const p of peaks(b.low.env, rate, 0.12)) hits.push({ t: p.t, voice: "kick", vel: p.v });
  for (const p of peaks(b.high.env, rate, 0.1)) hits.push({ t: p.t, voice: "snare", vel: p.v * 0.9 });
  for (const p of peaks(b.mid.env, rate, 0.09)) hits.push({ t: p.t, voice: "lead", vel: p.v * 0.8 });
  // Bass: the low level on every beat of the mix's grid.
  let maxLow = 0;
  for (const v of b.low.level) maxLow = Math.max(maxLow, v);
  for (let bar = 0; bar + 1 < layout.grid.length; bar++) {
    const g = layout.grid[bar]!;
    for (let q = 0; q < 4; q++) {
      const t = g.t + (q * 60) / g.bpm;
      const f = Math.min(b.frames - 1, Math.floor((t * rate) / HOP) + 2);
      if (f >= 0 && maxLow > 0) hits.push({ t, voice: "bass", vel: Math.min(1, (b.low.level[f]! / maxLow) * 1.2) });
    }
  }
  // A crash where a new track comes in.
  for (const tr of layout.transitions) hits.push({ t: tr.atSec + (tr.kind === "blend" || tr.kind === "crossfade" || tr.kind === "drift" ? (tr.bars * 240) / (layout.grid[tr.at]?.bpm ?? 120) / 2 : 0), voice: "crash", vel: 0.8 });
  hits.sort((x, y) => x.t - y.t);

  // Parts: each track's own parts on the mix grid; in a transition the new track takes over halfway.
  const sections: ClipTimeline["sections"] = [];
  const timeOfBar = (bar: number) => layout.grid[Math.max(0, Math.min(layout.grid.length - 1, bar))]!.t;
  layout.segments.forEach((seg, i) => {
    const tin = i > 0 ? layout.transitions[i - 1]! : null;
    const tout = layout.transitions[i] ?? null;
    const half = (tr: typeof tin) => (tr && tr.kind !== "cut" && tr.kind !== "echo" ? Math.floor(tr.bars / 2) : 0);
    const from = seg.start + half(tin);
    const to = seg.end - (tout ? (tout.kind === "cut" || tout.kind === "echo" ? 0 : tout.bars - half(tout)) : 0);
    const parts = seg.track.parts ?? [{ kind: "verse" as SectionKind, startBar: 0, bars: seg.track.bars }];
    // The first track bar used (the segment may start at a cue later in the track).
    const firstUsed = Math.round(((seg.anchors[0]?.[1] ?? seg.track.firstBeat) - seg.track.firstBeat) / (240 / seg.track.bpm));
    for (const p of parts) {
      const a = Math.max(from, seg.start + Math.round(p.startBar - firstUsed));
      const z = Math.min(to, seg.start + Math.round(p.startBar + p.bars - firstUsed));
      if (z <= a) continue;
      sections.push({ kind: p.kind, start: timeOfBar(a), end: i === layout.segments.length - 1 && z === to ? seconds : timeOfBar(z), label: seg.track.name });
    }
  });
  if (!sections.length) sections.push({ kind: "verse", start: 0, end: seconds, label: layout.segments[0]?.track.name ?? "" });
  sections.sort((x, y) => x.start - y.start);
  const avg = layout.grid.reduce((n, g) => n + g.bpm, 0) / Math.max(1, layout.grid.length);
  return { seconds, beatSec: 60 / avg, hits, sections };
}
