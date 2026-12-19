import { arrangement, songBars, type SectionKind, type Song } from "./song";
import { STYLE_INFO, type MusicStyle } from "./settings";
import { DJ_LIMITS, ENERGY_LABEL, energyArc, type DjPlan, type TransitionKind } from "./dj";
import { anchorMap, Wsola } from "./dsp/wsola";
import { db, ep, Limiter, loudnessDb, LowPass, ramp } from "./dsp/filters";

/**
 * The AI-DJ on real audio. Every track in a mix is an audio recording (a PromptPlay master file, or an
 * audio file of the maker's own), and the mix is made from that audio, like a DJ with two decks:
 *
 * - Beat grid: tempo and the first downbeat of each track (known for PromptPlay masters, measured on the
 *   device for the maker's own files). The mix runs on one bar grid.
 * - Tempo: during a transition the incoming track is time-stretched (pitch stays) to the tempo of the
 *   track that is playing, so their bars run together; afterwards the tempo moves to the new track's own
 *   tempo over a few bars. At most 10 % stretch; tracks further apart get an echo transition instead.
 * - Transitions start and end on bar lines. "blend": the new track's highs come in first, the bass lines
 *   are swapped on one bar line halfway (never two bass lines at once), then the old highs go out.
 * - Loudness: every track is set to the same loudness first; a limiter catches peaks. No silences.
 *
 * The local AI only fills in the plan (style, mood, energy curve, transition); choosing the tracks for
 * that plan, the order, the cue points and the transitions are fixed, explainable rules here.
 */

export const MIX_RATE = 32_000;
export const TARGET_DB = -16;
export const MAX_STRETCH = 0.1;
export const DEFAULT_TRACK_SECONDS = 75;

export type AudioSource = "house" | "file" | "mine";
export type AudioTransitionKind = TransitionKind | "echo" | "drift";

export interface AudioTrackMeta {
  id: string;
  name: string;
  source: AudioSource;
  style: MusicStyle | null;
  energy: 0 | 1 | 2 | null;
  color: "bright" | "dark" | null;
  root: number | null;
  /** Tempo of the recording; for a track without a clear beat this is a stand-in and beat === false. */
  bpm: number;
  beat: boolean;
  /** Seconds from the start of the audio to bar 0. */
  firstBeat: number;
  /** Whole bars from firstBeat. */
  bars: number;
  seconds: number;
  /** Bars at the start meant for mixing in (PromptPlay: the intro). */
  introBars: number;
  /** Bar where the ending starts (PromptPlay: the outro); a mix-out ends at or before it. */
  endStart: number;
  /** Bars where a new part starts (phrase boundaries), for cue points. */
  cues: number[];
  /** For PromptPlay masters: the kind of part that ends at each cue (index i = part before cues[i]); "" when unknown. */
  cueBefore?: string[];
  /** For PromptPlay masters: the parts of the track (intro, verse, chorus, …), for the music video. */
  parts?: { kind: SectionKind; startBar: number; bars: number }[];
  /** Measured loudness in dB, when known. */
  loudness: number | null;
}

/** Metadata of a PromptPlay master, from its recipe (the master starts bar 0 at 50 ms). */
export function houseMeta(id: string, name: string, song: Song): AudioTrackMeta {
  const m = song.music;
  const parts = arrangement(song);
  const bars = songBars(song);
  const outro = parts.at(-1)?.kind === "outro" ? parts.at(-1)!.bars : 0;
  return {
    id, name, source: "house", style: m.style, energy: m.energy as 0 | 1 | 2, color: m.color, root: m.root,
    bpm: m.bpm, beat: m.style !== "ambient", firstBeat: 0.05, bars, seconds: bars * (240 / m.bpm) + 2,
    introBars: parts[0]?.kind === "intro" ? parts[0].bars : 0,
    endStart: bars - outro, cues: parts.map((p) => p.startBar), cueBefore: parts.map((_, i) => parts[i - 1]?.kind ?? ""), parts: parts.map((p) => ({ kind: p.kind, startBar: p.startBar, bars: p.bars })), loudness: null,
  };
}

/** Metadata of the maker's own file after on-device analysis. */
export function fileMeta(id: string, name: string, seconds: number, tempo: { bpm: number; firstBeat: number; confidence: number }, loudness: number): AudioTrackMeta {
  const beat = tempo.confidence >= 0.35;
  const bpm = beat ? tempo.bpm : 120;
  const firstBeat = beat ? tempo.firstBeat : 0;
  const bars = Math.max(1, Math.floor((seconds - firstBeat) / (240 / bpm)));
  const cues = Array.from({ length: Math.floor(bars / 8) + 1 }, (_, i) => i * 8);
  // Unknown structure: assume the last 8 bars may be an ending (a fade-out or a final chord), so a mix-out
  // happens before them; as the last track of a mix the file still plays to its very end.
  const endStart = bars >= 24 ? Math.floor((bars - 8) / 4) * 4 : bars;
  return { id, name, source: "file", style: null, energy: null, color: null, root: null, bpm, beat, firstBeat, bars, seconds, introBars: Math.min(8, bars), endStart, cues: cues.filter((c) => c <= endStart), loudness };
}

// ── Choosing tracks ───────────────────────────────────────────────────────────────────────────────

export interface AudioPick { id: string; reasons: string[] }

const GROUP_OF = (s: MusicStyle | null) => (s ? STYLE_INFO[s].group : null);

/** How well a track fits a place in the mix (higher is better), with reasons in plain words. */
/**
 * The tempo a place in the mix should have: within the style's own range, or for a mix of styles a tempo
 * that rises with the energy (about 102 BPM calm, 114 normal, 126 energetic), so a mix from calm to energetic
 * also climbs in tempo step by step instead of staying in the first track's tempo family.
 */
export function laneFor(plan: Pick<DjPlan, "style" | "start" | "end">, energy: number): number {
  const e = Math.max(0, Math.min(2, Math.round(energy)));
  // One style: its own slow, usual and fast tempo for calm, normal and energetic places.
  if (plan.style !== "mixed") return STYLE_INFO[plan.style].bpm[e]!;
  return [102, 114, 126][e]!;
}

function fit(t: AudioTrackMeta, plan: DjPlan, energy: number, prev: AudioTrackMeta | null): { s: number; why: string[] } {
  let s = 0;
  const why: string[] = [];
  if (plan.style !== "mixed") {
    if (t.style === plan.style) { s += 4; why.push(`${STYLE_INFO[t.style].label}, zoals gevraagd`); }
    else if (t.style && GROUP_OF(t.style) === GROUP_OF(plan.style)) { s += 1; why.push(`${STYLE_INFO[t.style].label}: verwant aan ${STYLE_INFO[plan.style].label}`); }
    else if (t.style) s -= 2;
  }
  // A DJ keeps a tempo family: stay near the tempo lane of the plan (from the style or the energy).
  s -= 4 * Math.abs(Math.log(t.bpm / laneFor(plan, energy)));
  if (t.energy !== null) {
    const de = Math.abs(t.energy - energy);
    s -= 3 * de;
    if (de === 0) why.push(`${ENERGY_LABEL[t.energy]}: past op deze plek in de mix`);
  }
  if (plan.mood !== "mixed" && t.color) { if (t.color === plan.mood) { s += 1.5; why.push(t.color === "bright" ? "vrolijke sfeer" : "donkere sfeer"); } else s -= 1.5; }
  if (prev) {
    const r = t.bpm / prev.bpm;
    const jump = Math.abs(Math.log(r));
    if (t.beat && prev.beat && jump <= Math.log(1 + MAX_STRETCH)) { s += 2 - jump * 12; why.push(`${Math.round(t.bpm)} BPM: beatmatch met ${Math.round(prev.bpm)} BPM mogelijk`); }
    else s -= 0.8 + jump * 2;
    if (t.root !== null && prev.root !== null && (t.root === prev.root || (t.root - prev.root + 12) % 12 === 7 || (prev.root - t.root + 12) % 12 === 7)) { s += 0.6; why.push("toonsoort sluit aan"); }
  }
  if (t.source !== "house") { s += plan.preferMine ? 3 : 0.3; if (plan.preferMine) why.push(t.source === "mine" ? "jouw eigen nummer" : "jouw eigen audiobestand"); }
  if (t.bars < 16) s -= 2;
  return { s, why };
}

/** The best unused track for one place in the mix (same rules as building the whole mix). */
export function pickFor(plan: DjPlan, energy: number, prev: AudioTrackMeta | null, pool: AudioTrackMeta[], used: Set<string>, next: AudioTrackMeta | null = null): AudioPick | null {
  let best: { t: AudioTrackMeta; s: number; why: string[] } | null = null;
  for (const t of pool) {
    if (used.has(t.id)) continue;
    const f = fit(t, plan, energy, prev);
    // In the middle of a mix the new track must also lead well into the one after it.
    if (next) {
      const jump = Math.abs(Math.log(next.bpm / t.bpm));
      if (t.beat && next.beat && jump <= Math.log(1 + MAX_STRETCH)) { f.s += 2 - jump * 12; f.why.push(`past ook op het tempo van ${next.name}`); }
      else f.s -= 0.8 + jump * 2;
    }
    if (!best || f.s > best.s + 1e-9) best = { t, ...f };
  }
  return best ? { id: best.t.id, reasons: best.why } : null;
}

/** The tracks for a plan, in mix order. Deterministic: the same plan and collection give the same choice. */
export function chooseTracks(plan: DjPlan, pool: AudioTrackMeta[]): AudioPick[] {
  // Beam search over whole orders (not one place at a time), so an early choice does not lock the mix
  // into one tempo family: keep the 60 best partial mixes at every place. Deterministic.
  const arc = energyArc(plan);
  interface Beam { picks: AudioPick[]; last: AudioTrackMeta | null; used: Set<string>; s: number }
  let beams: Beam[] = [{ picks: [], last: null, used: new Set(), s: 0 }];
  for (const energy of arc) {
    const next: Beam[] = [];
    for (const b of beams) {
      for (const t of pool) {
        if (b.used.has(t.id)) continue;
        const f = fit(t, plan, energy, b.last);
        next.push({ picks: [...b.picks, { id: t.id, reasons: f.why }], last: t, used: new Set([...b.used, t.id]), s: b.s + f.s });
      }
    }
    if (!next.length) break;
    next.sort((x, y) => y.s - x.s || (x.picks.map((p) => p.id).join() < y.picks.map((p) => p.id).join() ? -1 : 1));
    beams = next.slice(0, 60);
  }
  return beams[0]!.picks;
}

// ── The mix plan: which bars of each track, and the transitions ────────────────────────────────────

export interface AudioSegment { track: string; from: number; to: number }
export interface AudioTransition { kind: AudioTransitionKind; bars: number; note?: string }
export interface AudioMix {
  segments: AudioSegment[];
  transitions: AudioTransition[];
  /** Whole mix faster or slower (fraction, e.g. 0.04 = 4 % faster); every track is time-stretched. */
  tempo?: number;
  /** Low tones (below ~180 Hz) of the whole mix up or down, in dB. */
  bassDb?: number;
}
export const MAX_TEMPO_SHIFT = 0.08;

export const TRANSITION_BARS: Record<AudioTransitionKind, number> = { blend: 8, crossfade: 4, cut: 0, echo: 2, drift: 4 };
export const AUDIO_TRANSITION_LABEL: Record<AudioTransitionKind, string> = {
  blend: "Blend met bas-wissel (EQ)",
  crossfade: "Crossfade op de maat",
  cut: "Harde wissel op de maat",
  echo: "Echo-uitloop, dan het nieuwe nummer op de eerste tel",
  drift: "Lange crossfade zonder beatmatch",
};

/** Can two tracks be beat-matched (both have a beat, tempo within the stretch limit)? */
export const matchable = (a: AudioTrackMeta, b: AudioTrackMeta) => a.beat && b.beat && Math.abs(Math.log(b.bpm / a.bpm)) <= Math.log(1 + MAX_STRETCH);

/** The transition actually used between two tracks: the wanted one when possible, otherwise the safe one. */
export function transitionFor(a: AudioTrackMeta, b: AudioTrackMeta, wanted: TransitionKind, bars: number | null): AudioTransition {
  if (wanted === "cut") return { kind: "cut", bars: 0 };
  if (!a.beat || !b.beat) return { kind: "drift", bars: bars ?? TRANSITION_BARS.drift, note: `${!a.beat ? a.name : b.name} heeft geen duidelijke beat: lange crossfade zonder beatmatch` };
  if (!matchable(a, b)) return { kind: "echo", bars: 2, note: `tempo's liggen te ver uit elkaar (${Math.round(a.bpm)} en ${Math.round(b.bpm)} BPM, meer dan ${Math.round(MAX_STRETCH * 100)} %): echo-overgang in plaats van beatmatch` };
  return { kind: wanted, bars: bars ?? TRANSITION_BARS[wanted] };
}

/** Round down to a multiple of 4 bars (phrases), at least `min`. */
const phrase = (n: number, min = 4) => Math.max(min, Math.floor(n / 4) * 4);

/**
 * The bars of each track and the transitions. Every track starts at bar 0 (its intro is the mix-in);
 * a track before the last stops at a cue point before its ending, so the mix-out happens on the last
 * bars of a part; the last track plays to the end of its recording.
 */
export function buildAudioMix(picks: AudioTrackMeta[], plan: Pick<DjPlan, "transition" | "lastTransition" | "transitionBars" | "seconds">): AudioMix | null {
  if (picks.length === 0) return null;
  const n = picks.length;
  const transitions: AudioTransition[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const wanted = i === n - 2 && plan.lastTransition ? plan.lastTransition : plan.transition;
    const t = transitionFor(picks[i]!, picks[i + 1]!, wanted, plan.transitionBars);
    t.bars = Math.max(0, Math.min(t.bars, DJ_LIMITS.maxTransitionBars, Math.floor(picks[i + 1]!.bars / 2)));
    if (t.kind === "blend" || t.kind === "crossfade") t.bars = Math.max(2, t.bars - (t.bars % 2));
    transitions.push(t);
  }
  // About 75 seconds per track unless the idea asked for a length.
  const perTrack = plan.seconds ? plan.seconds / n : DEFAULT_TRACK_SECONDS;
  const segments = picks.map((t, i) => {
    const last = i === n - 1;
    if (last) {
      // The last track ends with its own ending; it comes in at a cue point so its part is about as long as the others.
      const wantBars = Math.round((perTrack + 10) / (240 / t.bpm));
      const froms = t.cues.filter((c) => t.bars - c >= Math.min(t.bars, 16) && (n === 1 ? c === 0 : true));
      const from = n === 1 ? 0 : froms.reduce((b, c) => (Math.abs(t.bars - c - wantBars) < Math.abs(t.bars - b - wantBars) ? c : b), 0);
      return { track: t.id, from, to: t.bars };
    }
    const outBars = transitions[i]!.kind === "echo" || transitions[i]!.kind === "cut" ? 0 : transitions[i]!.bars;
    // The transition bars are shared with the next track, so they count only once in the mix's length.
    const want = Math.round(perTrack / (240 / t.bpm)) + outBars;
    const minBars = Math.max(8, (transitions[i - 1]?.bars ?? 0) + outBars + 4);
    // End on a cue point (a new part starts there) at or before the ending, closest to the wanted length.
    // Prefer to leave after a full part (chorus, verse): not straight out of a quiet break or out of a
    // build-up whose drop would then never come.
    const before = (c: number) => { const k = t.cues.indexOf(c); return k >= 0 ? t.cueBefore?.[k] ?? "" : ""; };
    const cost = (c: number) => Math.abs(c - want) + (["break", "build", "intro"].includes(before(c)) ? 12 : 0);
    const ends = [...new Set([...t.cues, t.endStart])].filter((c) => c >= minBars && c <= t.endStart);
    const to = ends.length ? ends.reduce((b, c) => (cost(c) < cost(b) ? c : b), ends[0]!) : Math.min(t.bars, phrase(Math.max(minBars, want)));
    return { track: t.id, from: 0, to };
  });
  return { segments, transitions };
}

// ── Layout on one bar grid ─────────────────────────────────────────────────────────────────────────

export interface GridBar { t: number; bpm: number }
export interface SegmentPlacement {
  index: number;
  track: AudioTrackMeta;
  /** Global bar where the segment starts and ends (exclusive). */
  start: number;
  end: number;
  /** Seconds in the mix. */
  startSec: number;
  endSec: number;
  /** Time map anchors in seconds: [mix time, track time]. */
  anchors: [number, number][];
  gain: number;
  /** Largest time-stretch used, as a fraction (0.03 = 3 %). */
  stretch: number;
}
export interface AudioLayout { grid: GridBar[]; segments: SegmentPlacement[]; transitions: (AudioTransition & { at: number; atSec: number })[]; seconds: number }

/**
 * Where every track sits in the mix. Global bar b starts at grid[b].t seconds and lasts 240/bpm.
 * In a beat-matched transition both tracks play the same bars at the outgoing track's tempo; after it,
 * the tempo moves to the new track's own tempo over up to 8 bars.
 */
export function layoutMix(mix: AudioMix, tracks: Map<string, AudioTrackMeta>): AudioLayout {
  const metas = mix.segments.map((s) => { const t = tracks.get(s.track); if (!t) throw new Error(`missing_track:${s.track}`); return t; });
  const starts: number[] = [];
  let at = 0;
  mix.segments.forEach((s, i) => {
    if (i > 0) {
      const tr = mix.transitions[i - 1]!;
      const overlap = tr.kind === "cut" || tr.kind === "echo" ? 0 : tr.bars;
      at = starts[i - 1]! + (mix.segments[i - 1]!.to - mix.segments[i - 1]!.from) - overlap;
    }
    starts.push(at);
  });
  const total = starts.at(-1)! + (mix.segments.at(-1)!.to - mix.segments.at(-1)!.from);
  // Tempo per global bar.
  const bpmOf: number[] = new Array(total).fill(0);
  for (let i = 0; i < metas.length; i++) {
    const s0 = starts[i]!, s1 = s0 + mix.segments[i]!.to - mix.segments[i]!.from;
    const tin = i > 0 ? mix.transitions[i - 1]! : null;
    const synced = tin && (tin.kind === "blend" || tin.kind === "crossfade");
    const overlapEnd = synced ? s0 + tin.bars : s0;
    const from = synced ? bpmOf[s0] || metas[i - 1]!.bpm : metas[i]!.bpm;
    const rampBars = Math.min(8, Math.max(1, s1 - overlapEnd - ((mix.transitions[i]?.bars ?? 0))));
    for (let b = Math.max(s0, overlapEnd); b < s1; b++) {
      const k = b - overlapEnd;
      bpmOf[b] = synced && k < rampBars ? from + (metas[i]!.bpm - from) * ((k + 1) / rampBars) : metas[i]!.bpm;
    }
    // In a drift transition the grid follows the incoming track; the outgoing keeps its own time.
    if (tin && (tin.kind === "drift")) for (let b = s0; b < overlapEnd + tin.bars && b < s1; b++) bpmOf[b] = metas[i]!.bpm;
    if (synced) for (let b = s0; b < overlapEnd; b++) bpmOf[b] = bpmOf[b] || from;
  }
  // The first track's own bars before any transition.
  for (let b = 0; b < total; b++) if (!bpmOf[b]) bpmOf[b] = bpmOf[b - 1] || metas[0]!.bpm;
  const shift = Math.max(-MAX_TEMPO_SHIFT, Math.min(MAX_TEMPO_SHIFT, mix.tempo ?? 0));
  if (shift) for (let b = 0; b < total; b++) bpmOf[b] = bpmOf[b]! * (1 + shift);
  const grid: GridBar[] = [];
  let t = 0;
  for (let b = 0; b <= total; b++) { grid.push({ t, bpm: bpmOf[Math.min(b, total - 1)]! }); t += 240 / bpmOf[Math.min(b, total - 1)]!; }
  grid[total]!.t = grid[total - 1]!.t + 240 / bpmOf[total - 1]!;

  const segments: SegmentPlacement[] = metas.map((m, i) => {
    const s = mix.segments[i]!;
    const start = starts[i]!, end = start + s.to - s.from;
    const tout = mix.transitions[i] ?? null;
    const anchors: [number, number][] = [];
    let stretch = 0;
    for (let b = start; b <= end; b++) {
      // Not on the grid: the outgoing side of a drift transition keeps its own time.
      if (tout && tout.kind === "drift" && b > end - tout.bars) continue;
      const trackBar = s.from + (b - start);
      anchors.push([grid[b]!.t, m.firstBeat + trackBar * (240 / m.bpm)]);
      if (b < end) stretch = Math.max(stretch, Math.abs(grid[b]!.bpm / m.bpm - 1));
    }
    const gain = m.loudness === null ? 1 : Math.max(0.25, Math.min(4, 10 ** ((TARGET_DB - m.loudness) / 20)));
    return { index: i, track: m, start, end, startSec: grid[start]!.t, endSec: grid[end]!.t, anchors, gain, stretch };
  });
  const transitions = mix.transitions.map((tr, i) => ({ ...tr, at: starts[i + 1]!, atSec: grid[starts[i + 1]!]!.t }));
  const last = segments.at(-1)!;
  // The last track rings out after its last bar (its closing chord), up to 4 seconds.
  const tail = Math.min(4, Math.max(0, last.track.seconds - (last.track.firstBeat + mix.segments.at(-1)!.to * 240 / last.track.bpm)));
  return { grid, segments, transitions, seconds: grid[total]!.t + tail };
}

/** Bar position (global bar + fraction) at a mix time in seconds. */
export function barAt(grid: GridBar[], sec: number): number {
  let lo = 0, hi = grid.length - 1;
  if (sec <= 0) return 0;
  if (sec >= grid[hi]!.t) return hi + (sec - grid[hi]!.t) / (240 / grid[hi]!.bpm);
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (grid[mid]!.t <= sec) lo = mid; else hi = mid; }
  return lo + (sec - grid[lo]!.t) / (grid[hi]!.t - grid[lo]!.t);
}

/**
 * Gains of a segment at bar position u: [low band, high band]. Low = below ~180 Hz (kick and bass).
 */
export function segmentGains(layout: AudioLayout, i: number, u: number, sec: number): [number, number] {
  const seg = layout.segments[i]!;
  const tin = i > 0 ? layout.transitions[i - 1]! : null;
  const tout = layout.transitions[i] ?? null;
  let low = 1, high = 1;
  const beat = (bars: number) => 1 / (4 * Math.max(1, bars));
  if (tin) {
    const p = tin.bars > 0 ? (u - seg.start) / tin.bars : 1;
    switch (tin.kind) {
      case "blend": high *= ep(2 * p); low *= ramp(p, 0.5, 0.5 + beat(tin.bars)); break;
      case "crossfade": case "drift": { const g = ep(p); low *= g; high *= g; break; }
      case "cut": { const g = ramp(sec, seg.startSec, seg.startSec + 0.005); low *= g; high *= g; break; }
      case "echo": { const g = ep((u - seg.start) * 4); low *= g; high *= g; break; } // one beat fade-in
    }
  }
  if (tout) {
    const endBar = seg.end;
    const p = tout.bars > 0 ? (u - (endBar - tout.bars)) / tout.bars : (u >= endBar ? 1 : 0);
    switch (tout.kind) {
      case "blend": high *= p < 0.5 ? 1 : ep(1 - 2 * (p - 0.5)); low *= 1 - ramp(p, 0.5, 0.5 + beat(tout.bars)); break;
      case "crossfade": { const g = ep(1 - p); low *= g; high *= g; break; }
      case "drift": { const endSec = seg.endSec, from = layout.transitions[i]!.atSec; const g = ep(1 - (sec - from) / Math.max(0.1, endSec - from)); low *= g; high *= g; break; }
      case "cut": { const g = 1 - ramp(sec, seg.endSec - 0.012, seg.endSec); low *= g; high *= g; break; }
      case "echo": { const g = ep(1 - (u - (endBar - tout.bars)) / tout.bars); low *= Math.max(0, g); high *= Math.max(0, g); break; }
    }
  }
  return [low, high];
}

// ── Rendering ──────────────────────────────────────────────────────────────────────────────────────

export interface MixResult {
  rate: number;
  pcm: Int16Array;
  seconds: number;
  layout: AudioLayout;
  /** Short-term loudness (1 s windows, dB) of the result, for checks and the screen. */
  loudness: number[];
  peak: number;
}

export type LoadAudio = (id: string) => Promise<Float32Array>;

/**
 * Render the mix to 16-bit mono PCM at MIX_RATE. Tracks are loaded one at a time (at most two in
 * memory), so a long mix fits on a phone. `onProgress` gets 0–1; the render yields to the page between
 * blocks so it stays responsive.
 */
export async function renderAudioMix(mix: AudioMix, metas: Map<string, AudioTrackMeta>, load: LoadAudio, onProgress?: (p: number) => void, isCancelled?: () => boolean): Promise<MixResult> {
  const rate = MIX_RATE;
  const layout0 = layoutMix(mix, metas);
  const data = new Map<number, Float32Array>();
  // Loudness of every track (measured on the bars that are used), then the layout with gains.
  for (let i = 0; i < mix.segments.length; i++) {
    const meta = layout0.segments[i]!.track;
    if (meta.loudness === null) {
      const x = await load(meta.id);
      const s = mix.segments[i]!;
      const a = Math.floor((meta.firstBeat + s.from * 240 / meta.bpm) * rate), b = Math.min(x.length, Math.floor((meta.firstBeat + s.to * 240 / meta.bpm) * rate));
      metas.set(meta.id, { ...meta, loudness: loudnessDb(x, rate, a, Math.max(a + rate, b)) });
    }
  }
  const layout = layoutMix(mix, metas);
  const total = Math.ceil(layout.seconds * rate);
  const pcm = new Int16Array(total);
  const limiter = new Limiter(rate, 0.89);
  const bassGain = 10 ** (Math.max(-30, Math.min(6, mix.bassDb ?? 0)) / 20);
  const lat = limiter.latency;
  const BLOCK = 4096;
  interface Deck { i: number; wsola: Wsola; split: LowPass; from: number; to: number; echo: Float32Array | null; echoPos: number }
  const decks = new Map<number, Deck>();
  const segs = layout.segments;
  let peak = 0;
  const loudness: number[] = [];
  let loudSum = 0, loudN = 0;
  for (let s0 = 0; s0 < total + lat; s0 += BLOCK) {
    if (isCancelled?.()) throw new Error("cancelled");
    const n = Math.min(BLOCK, total + lat - s0);
    const out = new Float32Array(n);
    for (const seg of segs) {
      const echoTail = layout.transitions[seg.index]?.kind === "echo" ? Math.round(rate * 2 * (240 / layout.grid[seg.end]!.bpm) / 4 * 4) : 0;
      const from = Math.floor(seg.startSec * rate);
      const to = seg.index === segs.length - 1 ? total : Math.ceil(seg.endSec * rate);
      if (s0 + n <= from || s0 >= to + echoTail) {
        if (s0 >= to + echoTail && decks.has(seg.index)) { decks.delete(seg.index); data.delete(seg.index); }
        continue;
      }
      let deck = decks.get(seg.index);
      if (!deck) {
        const x = data.get(seg.index) ?? await load(seg.track.id);
        data.set(seg.index, x);
        const map = anchorMap(seg.anchors.map(([o, i]) => [o * rate, i * rate]));
        deck = { i: seg.index, wsola: new Wsola(x, map, s0), split: new LowPass(180, rate), from, to, echo: echoTail ? new Float32Array(Math.round(rate * 60 / layout.grid[Math.max(0, seg.end - 1)]!.bpm * 0.75)) : null, echoPos: 0 };
        decks.set(seg.index, deck);
      }
      const src = deck.wsola.read(n);
      let gl = 0, gh = 0;
      for (let k = 0; k < n; k++) {
        const pos = s0 + k;
        const sec = pos / rate;
        let y = 0;
        if (pos >= from && pos < to) {
          // Gains change smoothly; computing them every 16 samples (0.5 ms) is exact enough.
          if (k % 16 === 0 || pos === from) [gl, gh] = segmentGains(layout, seg.index, barAt(layout.grid, sec), sec);
          const lo = deck.split.step(src[k]!);
          const hi = src[k]! - lo;
          y = (gl * bassGain * lo + gh * hi) * seg.gain;
        } else deck.split.step(0);
        if (deck.echo) {
          // Echo-out: the last bars feed a dotted-eighth delay; the echoes keep ringing after the track stops.
          const tr = layout.transitions[seg.index]!;
          const echoStart = layout.grid[seg.end - tr.bars]!.t * rate;
          const send = pos >= echoStart && pos < to ? src[k]! * seg.gain * 0.6 : 0;
          const d = deck.echo[deck.echoPos]!;
          deck.echo[deck.echoPos] = send + d * 0.55;
          deck.echoPos = (deck.echoPos + 1) % deck.echo.length;
          const fade = pos < to ? 1 : Math.max(0, 1 - (pos - to) / echoTail);
          y += d * 0.7 * fade;
        }
        out[k]! += y;
      }
    }
    // Limiter, and a 10 ms fade at both ends.
    for (let k = 0; k < n; k++) {
      const pos = s0 + k;
      const y = limiter.step(pos < total ? out[k]! : 0);
      const w = pos - lat;
      if (w < 0 || w >= total) continue;
      const edge = Math.min(1, w / (rate * 0.01), (total - w) / (rate * 0.01));
      const v = Math.max(-1, Math.min(1, y * edge));
      peak = Math.max(peak, Math.abs(v));
      pcm[w] = Math.round(v * 32767);
      loudSum += v * v;
      if (++loudN === rate) { loudness.push(db(Math.sqrt(loudSum / rate))); loudSum = 0; loudN = 0; }
    }
    onProgress?.(Math.min(1, s0 / total));
    if ((s0 / BLOCK) % 8 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  onProgress?.(1);
  // Cut digital silence after the last track has rung out (keep a quarter second).
  let end = pcm.length - 1;
  while (end > 0 && Math.abs(pcm[end]!) < 33) end--;
  const len = Math.min(pcm.length, end + Math.round(rate * 0.25));
  const out = len < pcm.length ? pcm.slice(0, len) : pcm;
  return { rate, pcm: out, seconds: out.length / rate, layout, loudness: loudness.slice(0, Math.floor(out.length / rate)), peak };
}

/** 16-bit PCM WAV bytes, mono. */
export function wavBytes(pcm: Int16Array, rate: number): Uint8Array {
  const bytes = new Uint8Array(44 + pcm.length * 2);
  const v = new DataView(bytes.buffer);
  const text = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  text(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); text(8, "WAVE");
  text(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, pcm.length * 2, true);
  new Int16Array(bytes.buffer, 44, pcm.length).set(pcm);
  return bytes;
}
