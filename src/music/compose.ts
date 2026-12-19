import { deriveSeed, int, makeRng, next } from "@/engine/rng";
import type { MusicSettings, MusicStyle } from "./settings";

/**
 * Pure, deterministic composer (fixed rules, no AI). Same settings ⇒ same notes on every device.
 * Everything is generated from the seed: chord order from a small set of common
 * progressions, melody by a seeded random walk over the scale. No samples, no
 * melodies copied from existing songs, no vocals.
 *
 * Time is counted in 16th-note steps; a bar has 16 steps.
 */

export const STEPS_PER_BAR = 16;

export type Voice = "kick" | "snare" | "ghost" | "hat" | "openhat" | "crash" | "bass" | "lead" | "pad" | "stab" | "guitar" | "sting" | "riser";
export type Section = "intro" | "main" | "rush";

export interface NoteEvent {
  /** Step inside the bar (0–15). */
  step: number;
  voice: Voice;
  /** MIDI notes; drums use []. */
  midi: number[];
  /** Length in steps. */
  len: number;
  /** Velocity 0–1. */
  vel: number;
}

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
} as const;

const PROGRESSIONS = {
  bright: [[0, 4, 5, 3], [0, 3, 5, 4], [0, 5, 3, 4], [0, 3, 0, 4]],
  dark: [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6], [0, 5, 3, 4]],
} as const;

function scaleOf(m: MusicSettings): readonly number[] {
  if (m.style === "funk" || m.style === "lofi" || m.style === "hiphop") return m.color === "dark" ? SCALES.dorian : SCALES.mixolydian;
  return m.color === "dark" ? SCALES.minor : SCALES.major;
}

/** MIDI note for a scale degree (may be negative or above 6) above `base` + root. */
export function degreeToMidi(m: MusicSettings, degree: number, base: number): number {
  const scale = scaleOf(m);
  const octave = Math.floor(degree / 7);
  const d = ((degree % 7) + 7) % 7;
  return base + m.root + scale[d]! + 12 * octave;
}

export function progression(m: MusicSettings): readonly number[] {
  const options = PROGRESSIONS[m.color];
  return options[deriveSeed(m.seed, 11) % options.length]!;
}

/** Scale degree of the chord root in a bar (4-bar loop). Intro bars use the tonic. */
export function chordDegree(m: MusicSettings, bar: number): number {
  if (bar < 0) return 0;
  return progression(m)[bar % 4]!;
}

const triad = (m: MusicSettings, degree: number, base: number) => [0, 2, 4].map((k) => degreeToMidi(m, degree + k, base));

// ── Drum patterns: one entry per step, 0 = rest, otherwise velocity. ────────
type Pattern = readonly number[];
const p = (hits: Record<number, number>): Pattern => Array.from({ length: 16 }, (_, i) => hits[i] ?? 0);

interface StyleKit {
  kick: Pattern;
  snare: Pattern;
  ghost: Pattern;
  hat: Pattern;
  openhat: Pattern;
  /** Steps where the bass plays (velocity), and whether it jumps an octave on off-steps. */
  bass: Pattern;
  bassOctaves: boolean;
  /** Chord voice: "pad" holds the bar, "stab" and "guitar" hit on the given steps. */
  chord: { voice: "pad" | "stab" | "guitar"; hits: Pattern; len: number };
  /** triad, seventh (jazzy), power (root + fifth + octave, for guitars). */
  shape?: "triad" | "seventh" | "power";
  /** Chord hits play one chord note at a time, cycling up (8-bit and synthwave arpeggios). */
  arp?: boolean;
  /** A held pad under the chord voice as well (orchestral strings, ambient, synthwave). */
  pad?: number;
  /** Bass notes held this many steps (default 1, or the gap to the next bass hit when "legato"). */
  bassLen?: number | "legato";
  /** Count-in without drums: a pad and a soft bass instead (calm styles). */
  softIntro?: boolean;
  /** Lead octave offset from the default (in octaves). */
  leadOctave?: number;
  /** Only from this energy level do the drums play (ambient: wild only). */
  drumsFrom?: 0 | 1 | 2;
  /** Chance per 8th (or 16th for funk) that the melody plays a note. */
  density: number;
  melodyGrid: 1 | 2 | 4;
  maxNoteLen: number;
}

const KITS: Record<MusicStyle, StyleKit> = {
  dance: {
    kick: p({ 0: 1, 4: 1, 8: 1, 12: 1 }),
    snare: p({ 4: 0.8, 12: 0.8 }),
    ghost: p({}),
    hat: p({ 0: 0.25, 1: 0.2, 3: 0.2, 4: 0.25, 5: 0.2, 7: 0.2, 8: 0.25, 9: 0.2, 11: 0.2, 12: 0.25, 13: 0.2, 15: 0.2 }),
    openhat: p({ 2: 0.45, 6: 0.45, 10: 0.45, 14: 0.45 }),
    bass: p({ 2: 0.9, 6: 0.9, 10: 0.9, 14: 0.9 }),
    bassOctaves: true,
    chord: { voice: "stab", hits: p({ 0: 0.5, 3: 0.4, 6: 0.45, 10: 0.4 }), len: 2 },
    density: 0.55,
    melodyGrid: 2,
    maxNoteLen: 4,
  },
  funk: {
    kick: p({ 0: 1, 6: 0.8, 10: 0.9 }),
    snare: p({ 4: 0.9, 12: 0.9 }),
    ghost: p({ 7: 0.25, 9: 0.2, 15: 0.25 }),
    hat: p({ 0: 0.35, 1: 0.15, 2: 0.3, 3: 0.15, 4: 0.35, 5: 0.15, 6: 0.3, 7: 0.15, 8: 0.35, 9: 0.15, 10: 0.3, 11: 0.15, 12: 0.35, 13: 0.15, 14: 0.3, 15: 0.15 }),
    openhat: p({ 14: 0.35 }),
    bass: p({ 0: 1, 3: 0.7, 6: 0.85, 8: 0.6, 10: 0.9, 11: 0.6, 14: 0.75 }),
    bassOctaves: true,
    chord: { voice: "stab", hits: p({ 2: 0.55, 5: 0.5, 9: 0.55, 13: 0.5 }), len: 1 },
    density: 0.4,
    melodyGrid: 1,
    maxNoteLen: 3,
  },
  ballad: {
    kick: p({ 0: 0.6, 8: 0.5 }),
    snare: p({ 4: 0.35, 12: 0.35 }),
    ghost: p({}),
    hat: p({ 0: 0.12, 2: 0.1, 4: 0.12, 6: 0.1, 8: 0.12, 10: 0.1, 12: 0.12, 14: 0.1 }),
    openhat: p({}),
    bass: p({ 0: 0.8, 8: 0.6 }),
    bassOctaves: false,
    chord: { voice: "pad", hits: p({ 0: 0.45 }), len: 16 },
    density: 0.5,
    melodyGrid: 4,
    maxNoteLen: 8,
  },
  metal: {
    kick: p({ 0: 1, 2: 0.9, 4: 0.6, 6: 0.9, 8: 1, 10: 0.9, 12: 0.6, 14: 0.9 }),
    snare: p({ 4: 1, 12: 1 }),
    ghost: p({}),
    hat: p({ 0: 0.3, 2: 0.3, 4: 0.3, 6: 0.3, 8: 0.3, 10: 0.3, 12: 0.3, 14: 0.3 }),
    openhat: p({}),
    bass: p({ 0: 0.9, 2: 0.8, 4: 0.8, 6: 0.8, 8: 0.9, 10: 0.8, 12: 0.8, 14: 0.8 }),
    bassOctaves: false,
    chord: { voice: "guitar", hits: p({ 0: 1, 2: 0.7, 3: 0.7, 6: 0.9, 8: 1, 10: 0.7, 11: 0.7, 14: 0.9 }), len: 1 },
    density: 0.45,
    melodyGrid: 2,
    maxNoteLen: 4,
  },
  ambient: {
    kick: p({ 0: 0.5 }),
    snare: p({ 12: 0.3 }),
    ghost: p({}),
    hat: p({ 4: 0.08, 12: 0.08 }),
    openhat: p({}),
    bass: p({ 0: 0.6 }),
    bassOctaves: false,
    bassLen: 16,
    chord: { voice: "pad", hits: p({ 0: 0.55 }), len: 16 },
    density: 0.3,
    melodyGrid: 4,
    maxNoteLen: 12,
    softIntro: true,
    leadOctave: 1,
    drumsFrom: 2,
  },
  orchestral: {
    kick: p({ 0: 0.9, 8: 0.6 }),
    snare: p({}),
    ghost: p({ 12: 0.35, 13: 0.4, 14: 0.45, 15: 0.5 }),
    hat: p({}),
    openhat: p({}),
    bass: p({ 0: 0.8, 8: 0.7 }),
    bassOctaves: false,
    bassLen: 8,
    chord: { voice: "stab", hits: p({ 0: 0.7, 6: 0.5, 10: 0.55 }), len: 2 },
    pad: 0.55,
    density: 0.5,
    melodyGrid: 2,
    maxNoteLen: 6,
    softIntro: true,
  },
  chiptune: {
    kick: p({ 0: 1, 8: 1, 10: 0.7 }),
    snare: p({ 4: 0.9, 12: 0.9 }),
    ghost: p({}),
    hat: p({ 0: 0.3, 2: 0.3, 4: 0.3, 6: 0.3, 8: 0.3, 10: 0.3, 12: 0.3, 14: 0.3 }),
    openhat: p({}),
    bass: p({ 0: 0.9, 2: 0.7, 4: 0.8, 6: 0.7, 8: 0.9, 10: 0.7, 12: 0.8, 14: 0.7 }),
    bassOctaves: true,
    chord: { voice: "stab", hits: p(Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, 0.45]))), len: 1 },
    arp: true,
    density: 0.6,
    melodyGrid: 1,
    maxNoteLen: 4,
  },
  rock: {
    kick: p({ 0: 1, 7: 0.6, 8: 0.9, 10: 0.7 }),
    snare: p({ 4: 1, 12: 1 }),
    ghost: p({}),
    hat: p({ 0: 0.3, 2: 0.25, 4: 0.3, 6: 0.25, 8: 0.3, 10: 0.25, 12: 0.3, 14: 0.25 }),
    openhat: p({}),
    bass: p({ 0: 0.9, 2: 0.7, 4: 0.8, 6: 0.7, 8: 0.9, 10: 0.7, 12: 0.8, 14: 0.7 }),
    bassOctaves: false,
    bassLen: 2,
    chord: { voice: "guitar", hits: p({ 0: 0.9, 3: 0.7, 6: 0.8, 8: 0.9, 11: 0.7, 14: 0.8 }), len: 3 },
    shape: "power",
    density: 0.45,
    melodyGrid: 2,
    maxNoteLen: 4,
  },
  hiphop: {
    kick: p({ 0: 1, 7: 0.7, 10: 0.9 }),
    snare: p({ 4: 1, 12: 1 }),
    ghost: p({ 15: 0.2 }),
    hat: p({ 0: 0.3, 2: 0.22, 4: 0.3, 6: 0.22, 8: 0.3, 10: 0.22, 12: 0.3, 14: 0.22 }),
    openhat: p({}),
    bass: p({ 0: 1, 10: 0.85 }),
    bassOctaves: false,
    bassLen: "legato",
    chord: { voice: "stab", hits: p({ 0: 0.55, 8: 0.45 }), len: 6 },
    shape: "seventh",
    density: 0.3,
    melodyGrid: 2,
    maxNoteLen: 4,
  },
  lofi: {
    kick: p({ 0: 0.75, 10: 0.6 }),
    snare: p({ 4: 0.55, 12: 0.55 }),
    ghost: p({ 7: 0.12, 15: 0.15 }),
    hat: p({ 0: 0.16, 2: 0.12, 4: 0.16, 6: 0.12, 8: 0.16, 10: 0.12, 12: 0.16, 14: 0.12 }),
    openhat: p({}),
    bass: p({ 0: 0.75, 8: 0.6 }),
    bassOctaves: false,
    bassLen: 6,
    chord: { voice: "stab", hits: p({ 0: 0.5, 7: 0.35 }), len: 7 },
    shape: "seventh",
    density: 0.35,
    melodyGrid: 2,
    maxNoteLen: 6,
  },
  techno: {
    kick: p({ 0: 1, 4: 1, 8: 1, 12: 1 }),
    snare: p({ 4: 0.6, 12: 0.6 }),
    ghost: p({}),
    hat: p(Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, i % 2 ? 0.14 : 0.2]))),
    openhat: p({ 2: 0.4, 6: 0.4, 10: 0.4, 14: 0.4 }),
    bass: p({ 1: 0.7, 2: 0.8, 3: 0.6, 5: 0.7, 6: 0.8, 7: 0.6, 9: 0.7, 10: 0.8, 11: 0.6, 13: 0.7, 14: 0.8, 15: 0.6 }),
    bassOctaves: true,
    chord: { voice: "stab", hits: p({ 3: 0.4, 11: 0.35 }), len: 1 },
    density: 0.2,
    melodyGrid: 2,
    maxNoteLen: 2,
  },
  dnb: {
    kick: p({ 0: 1, 10: 0.9 }),
    snare: p({ 4: 1, 12: 1 }),
    ghost: p({ 7: 0.25, 9: 0.2, 14: 0.2 }),
    hat: p(Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, i % 2 ? 0.12 : 0.22]))),
    openhat: p({}),
    bass: p({ 0: 1, 6: 0.8 }),
    bassOctaves: false,
    bassLen: "legato",
    chord: { voice: "pad", hits: p({ 0: 0.4 }), len: 16 },
    density: 0.35,
    melodyGrid: 2,
    maxNoteLen: 6,
  },
  synthwave: {
    kick: p({ 0: 1, 8: 1 }),
    snare: p({ 4: 1, 12: 1 }),
    ghost: p({}),
    hat: p({ 0: 0.2, 2: 0.2, 4: 0.2, 6: 0.2, 8: 0.2, 10: 0.2, 12: 0.2, 14: 0.2 }),
    openhat: p({}),
    bass: p(Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, i % 2 ? 0.6 : 0.8]))),
    bassOctaves: true,
    chord: { voice: "pad", hits: p({ 0: 0.5 }), len: 16 },
    density: 0.45,
    melodyGrid: 2,
    maxNoteLen: 6,
  },
};

// ── Melody: two 2-bar motifs generated from the seed. ────────────────────────
interface MotifNote { step: number; degree: number; len: number }
const motifCache = new Map<string, MotifNote[][]>();

function makeMotif(m: MusicSettings, stream: number, bars: [number, number]): MotifNote[] {
  const kit = KITS[m.style];
  const rng = makeRng(deriveSeed(m.seed, stream));
  const density = kit.density + (m.energy - 1) * 0.1;
  const onsets: number[] = [];
  for (let s = 0; s < 32; s += kit.melodyGrid) if (s === 0 || next(rng) < density) onsets.push(s);
  let degree = [0, 2, 4][int(rng, 3)]!;
  const notes: MotifNote[] = [];
  onsets.forEach((step, i) => {
    const moves = [-2, -1, -1, 1, 1, 2, 0, 3];
    degree = Math.max(-2, Math.min(9, degree + moves[int(rng, moves.length)]!));
    // Strong beats land on a tone of that bar's chord.
    if (step % 8 === 0) {
      const chord = chordDegree(m, bars[step < 16 ? 0 : 1]);
      const tones = [chord, chord + 2, chord + 4, chord + 7].map((t) => t % 7);
      degree = tones.reduce((best, t) => (Math.abs(t - degree) < Math.abs(best - degree) ? t : best), tones[0]!);
    }
    const gap = (onsets[i + 1] ?? 32) - step;
    notes.push({ step, degree, len: Math.max(1, Math.min(kit.maxNoteLen, gap)) });
  });
  return notes;
}

/**
 * Four 2-bar motifs: A, A' (ends home), and both a third higher for the second phrase. `variant` gives
 * another melody over the same chords (other random streams, same seed, so the same progression).
 */
function motifs(m: MusicSettings, variant = 0): MotifNote[][] {
  const key = `${JSON.stringify(m)}|${variant}`;
  const cached = motifCache.get(key);
  if (cached) return cached;
  const a = makeMotif(m, 21 + 100 * variant, [0, 1]);
  const bEnd = makeMotif(m, 22 + 100 * variant, [2, 3]).filter((n) => n.step >= 16);
  const b = [...a.filter((n) => n.step < 16), ...bEnd].map((n) => ({ ...n }));
  const last = b.at(-1);
  if (last) last.degree = 0;
  const lift = (ns: MotifNote[]) => ns.map((n) => ({ ...n, degree: n.degree + 2 }));
  const result = [a, b, lift(a), b];
  if (motifCache.size > 32) motifCache.clear();
  motifCache.set(key, result);
  return result;
}

const scaleVel = (v: number, m: MusicSettings) => Math.min(1, v * (0.85 + 0.1 * m.energy));

/** All notes of one bar. Bars before 0 are the count-in (intro). */
export function barEvents(m: MusicSettings, section: Section, bar: number, variant = 0): NoteEvent[] {
  const kit = KITS[m.style];
  const out: NoteEvent[] = [];
  const chord = chordDegree(m, bar);
  const add = (step: number, voice: Voice, vel: number, midi: number[] = [], len = 1) => {
    if (vel > 0) out.push({ step, voice, midi, len, vel: Math.min(1, vel) });
  };

  if (section === "intro" && kit.softIntro) {
    // Calm styles: no drums in the count-in, a held chord and a soft low note.
    add(0, "pad", 0.4, triad(m, 0, 60), 16);
    add(0, "bass", 0.45, [degreeToMidi(m, 0, 36)], 16);
    if (bar === -1 && m.style === "orchestral") for (let s = 8; s < 16; s += 2) add(s, "ghost", 0.2 + (s - 8) * 0.05);
    return out;
  }
  if (section === "intro") {
    // Count-in: soft pulse that builds up, with a snare roll into the start.
    for (let s = 0; s < 16; s += 4) add(s, "bass", 0.55, [degreeToMidi(m, 0, 36)], 2);
    for (let s = 0; s < 16; s += 2) add(s, "hat", 0.18);
    add(0, "kick", 0.6);
    if (m.style === "ballad" || m.style === "synthwave") add(0, "pad", 0.35, triad(m, 0, 60), 16);
    if (bar === -1) for (let s = 8; s < 16; s++) add(s, "snare", 0.25 + (s - 8) * 0.07);
    return out;
  }

  const rush = section === "rush";
  const energy = m.energy;
  const drums = energy >= (kit.drumsFrom ?? 0) || (rush && (kit.drumsFrom ?? 0) < 2);
  if (drums) kit.kick.forEach((v, s) => add(s, "kick", scaleVel(v, m)));
  if (m.style === "metal" && (energy === 2 || rush)) for (let s = 1; s < 16; s += 2) add(s, "kick", 0.7);
  if (drums) {
    kit.snare.forEach((v, s) => add(s, "snare", scaleVel(v, m)));
    if (energy > 0 || rush || m.style === "orchestral") kit.ghost.forEach((v, s) => add(s, "ghost", v));
    kit.hat.forEach((v, s) => { if (energy > 0 || s % 4 === 0 || rush) add(s, "hat", v); });
    if (rush && kit.hat.some((v) => v > 0)) for (let s = 0; s < 16; s++) if (!kit.hat[s]) add(s, "hat", 0.2);
    kit.openhat.forEach((v, s) => add(s, "openhat", v));
    if (rush && m.style !== "metal" && m.style !== "orchestral" && m.style !== "ambient") { add(6, "snare", 0.35); add(14, "snare", 0.45); add(15, "snare", 0.5); }
    if (rush && m.style === "orchestral") for (let s = 0; s < 16; s += 2) add(s, "ghost", 0.25 + s * 0.02);
  } else if (rush) {
    // Ambient never gets a beat, but a rush still lifts it: a soft pulse on the quarter notes.
    for (let s = 0; s < 16; s += 4) add(s, "kick", 0.35);
  }

  // Bass follows the chord root.
  const bassHits = kit.bass.map((v, s) => (v ? s : -1)).filter((s) => s >= 0);
  kit.bass.forEach((v, s) => {
    if (!v) return;
    const octaveStyle = m.style === "synthwave" || m.style === "chiptune" || m.style === "techno";
    const up = kit.bassOctaves && (octaveStyle ? s % 2 === 1 : s % 4 !== 0 && (s === 3 || s === 11 || (m.style === "dance" && s % 4 === 2 && s >= 8)));
    const nextHit = bassHits.find((h) => h > s) ?? 16;
    const len = kit.bassLen === "legato" ? nextHit - s : kit.bassLen ?? (m.style === "ballad" ? 8 : 1);
    add(s, "bass", scaleVel(v, m), [degreeToMidi(m, chord, 36) + (up ? 12 : 0)], len);
  });
  if (rush && m.style === "ballad") add(4, "bass", 0.6, [degreeToMidi(m, chord, 36)], 4);

  // Chords.
  const power = kit.shape === "power" || kit.chord.voice === "guitar";
  const chordNotes = power
    ? [degreeToMidi(m, chord, 40), degreeToMidi(m, chord, 40) + 7, degreeToMidi(m, chord, 52)]
    : kit.shape === "seventh" ? [0, 2, 4, 6].map((k) => degreeToMidi(m, chord + k, 60)) : triad(m, chord, 60);
  if (kit.arp) {
    // One note at a time, up the chord and back: the classic 8-bit arpeggio.
    const arp = [...chordNotes, chordNotes[0]! + 12, ...chordNotes.slice(1).reverse()];
    let i = 0;
    kit.chord.hits.forEach((v, s) => { if (v) add(s, kit.chord.voice, v, [arp[i++ % arp.length]!], kit.chord.len); });
  } else kit.chord.hits.forEach((v, s) => add(s, kit.chord.voice, v, chordNotes, kit.chord.len));
  if (kit.pad) add(0, "pad", kit.pad, triad(m, chord, 60), 16);

  // Melody: 8-bar loop of four 2-bar motifs. Rush plays it an octave higher.
  const loopBar = ((bar % 8) + 8) % 8;
  const motif = motifs(m, variant)[Math.floor(loopBar / 2)]!;
  const offset = (loopBar % 2) * 16;
  const leadBase = (m.style === "ballad" ? 67 : 72) - 12 + (rush ? 12 : 0) + 12 * (kit.leadOctave ?? 0);
  for (const n of motif) {
    if (n.step < offset || n.step >= offset + 16) continue;
    let degree = n.degree;
    // Extra melodies (game music variants) land on a tone of this bar's chord on the strong beats. The
    // theme (variant 0) stays exactly as it always was, so saved songs keep sounding the same.
    if (variant > 0 && (n.step - offset) % 8 === 0) {
      const tones = [0, 2, 4].map((k) => chord + k);
      degree = tones.reduce((best, t) => {
        const near = (x: number) => Math.min(...[-7, 0, 7].map((o) => Math.abs(x + o - degree)));
        return near(t) < near(best) ? t : best;
      }, tones[0]!);
      const shift = [-7, 0, 7].reduce((b, o) => (Math.abs(degree + o - n.degree) < Math.abs(degree + b - n.degree) ? o : b), 0);
      degree += shift;
    }
    add(n.step - offset, "lead", m.style === "ballad" || m.style === "ambient" ? 0.5 : 0.6, [degreeToMidi(m, degree, leadBase)], n.len);
  }
  if (bar % 8 === 0 && drums && m.style !== "lofi") add(0, "crash", 0.5);
  return out;
}

/** Short three-note flourish on the current chord for a pickup. Steps relative to the cue. */
export function stingEvents(m: MusicSettings, bar: number): NoteEvent[] {
  const chord = chordDegree(m, bar);
  return [0, 2, 4].map((k, i) => ({ step: i, voice: "sting" as const, midi: [degreeToMidi(m, chord + k + 7, 72)], len: 1, vel: 0.5 }));
}

/** Final cadence at the end of a round: crash, tonic chord held, root in the bass. */
export function outroEvents(m: MusicSettings): NoteEvent[] {
  return [
    { step: 0, voice: "crash", midi: [], len: 1, vel: 0.7 },
    { step: 0, voice: "kick", midi: [], len: 1, vel: 1 },
    { step: 0, voice: "pad", midi: triad(m, 0, 60), len: 24, vel: 0.5 },
    { step: 0, voice: "bass", midi: [degreeToMidi(m, 0, 36)], len: 16, vel: 0.8 },
    { step: 0, voice: "lead", midi: [degreeToMidi(m, 0, 72)], len: 16, vel: 0.45 },
  ];
}
