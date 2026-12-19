import { z } from "zod";
import { barEvents, outroEvents, STEPS_PER_BAR, type NoteEvent } from "./compose";
import { decodeMusic, encodeMusic, MusicSettingsSchema, STYLE_INFO, type MusicSettings } from "./settings";

/**
 * A song for "Muziek maken": the game-music settings plus an arrangement. Everything is deterministic,
 * so a song is fully described by a few numbers: the same code plays the same song on every device and
 * renders the same WAV. Instrumental only; nothing is sampled or copied.
 *
 * The arrangement comes from, in order of priority: the maker's own edited parts, a target length for a
 * video (15, 30 or 60 seconds, fitted to the tempo), or the full form.
 */

export const SONG_FORMS = ["classic", "build_drop", "calm_story", "short_loop", "hook"] as const;
export type SongForm = (typeof SONG_FORMS)[number];
export const FORM_LABEL: Record<SongForm, string> = {
  classic: "Klassiek (couplet en refrein)",
  build_drop: "Opbouw en drop",
  calm_story: "Rustig verhaal",
  short_loop: "Korte loop",
  hook: "Dansbare hook",
};

export const SONG_LENGTHS = ["full", "15", "30", "60"] as const;
export type SongLength = (typeof SONG_LENGTHS)[number];
export const LENGTH_LABEL: Record<SongLength, string> = { full: "Heel nummer", 15: "15 sec", 30: "30 sec", 60: "60 sec" };

export const SECTION_KINDS = ["intro", "verse", "build", "chorus", "break", "outro"] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];
export const SECTION_LABEL: Record<SectionKind, string> = { intro: "Intro", verse: "Couplet", build: "Opbouw", chorus: "Refrein", break: "Break", outro: "Slot" };

/** How one part is played on top of its kind: softer, bigger (the full groove) or fading out. */
export const PART_FEELS = ["soft", "big", "fade"] as const;
export type PartFeel = (typeof PART_FEELS)[number];
export const FEEL_LABEL: Record<PartFeel, string> = { soft: "rustiger", big: "groter", fade: "sterft uit" };

/**
 * Instrument levels, 0 (off) to 4 (much more); 2 is the composer's own balance. Only these four groups
 * exist: the music is made with synthesizers, there are no real or sampled instruments.
 */
export const MIX_GROUPS = ["drums", "bass", "chords", "melody"] as const;
export type MixGroup = (typeof MIX_GROUPS)[number];
export type MixLevels = Record<MixGroup, number>;
export const MIX_LABEL: Record<MixGroup, string> = { drums: "Drums", bass: "Bas", chords: "Akkoorden", melody: "Melodie" };
/** Level names. Levels 3 and 4 are "luid" and "extra luid", so "minder bas" from 4 reads "extra luid → luid" (not "veel → meer"). */
export const LEVEL_LABEL = ["uit", "zacht", "normaal", "luid", "extra luid"] as const;
export const DEFAULT_MIX: MixLevels = { drums: 2, bass: 2, chords: 2, melody: 2 };
/** Loudness factor per level (applied to note velocities). */
const LEVEL_GAIN = [0, 0.5, 1, 1.4, 1.8] as const;

/** `mix`: instrument levels for this part only (all four groups), on top of nothing else: they replace the song's levels there. */
export interface SongSection { kind: SectionKind; bars: number; startBar: number; feel?: PartFeel; mix?: MixLevels }
export interface SongPart { kind: SectionKind; bars: number; feel?: PartFeel; mix?: MixLevels }
/** What the arrangement depends on (also used inside the schema, so typed by hand). */
export interface SongShape { music: { bpm: number }; form: SongForm; length?: SongLength; parts?: SongPart[] }

const FORMS: Record<SongForm, [SectionKind, number][]> = {
  classic: [["intro", 4], ["verse", 8], ["build", 2], ["chorus", 8], ["break", 4], ["verse", 4], ["build", 2], ["chorus", 8], ["outro", 2]],
  build_drop: [["intro", 4], ["verse", 4], ["build", 4], ["chorus", 8], ["break", 4], ["build", 4], ["chorus", 8], ["outro", 2]],
  calm_story: [["intro", 4], ["verse", 8], ["break", 4], ["verse", 8], ["chorus", 8], ["outro", 4]],
  short_loop: [["intro", 2], ["verse", 4], ["chorus", 4], ["outro", 2]],
  // Straight to the catchy part: one count-in bar with a snare roll, the full groove, a final hit.
  hook: [["intro", 1], ["chorus", 8], ["outro", 1]],
};

export const LIMITS = { parts: 24, partBars: 16, bars: 96, seconds: 240 } as const;

const Level = z.int().min(0).max(4);
const MixSchema = z.object({ drums: Level, bass: Level, chords: Level, melody: Level }).strict();
const PartSchema = z.object({ kind: z.enum(SECTION_KINDS), bars: z.int().min(1).max(LIMITS.partBars), feel: z.enum(PART_FEELS).optional(), mix: MixSchema.optional() }).strict();
export const SongSchema = z.object({
  v: z.literal(1),
  music: MusicSettingsSchema,
  form: z.enum(SONG_FORMS),
  /** Target length for a video; absent or "full" = the whole form. */
  length: z.enum(SONG_LENGTHS).optional(),
  /** The maker's own arrangement; overrides form and length. */
  parts: z.array(PartSchema).min(1).max(LIMITS.parts).optional(),
  /** Instrument levels; absent = the composer's own balance (all 2). */
  mix: MixSchema.optional(),
}).strict().refine((s) => !s.parts || s.parts.reduce((n: number, p: SongPart) => n + p.bars, 0) <= LIMITS.bars, { message: "Too many bars" })
  .refine((s) => songSeconds(s as SongShape) <= LIMITS.seconds, { message: "Too long" });
export type Song = z.infer<typeof SongSchema>;

export function parseSong(input: unknown): Song | null {
  const r = SongSchema.safeParse(input);
  return r.success ? r.data : null;
}

export const barSeconds = (m: Pick<MusicSettings, "bpm">): number => (4 * 60) / m.bpm;

/**
 * Fit a form to a video length: about `seconds` long (the final chord rings ~2 s), ending on the chorus.
 * Short clips get the catchy part straight away; longer ones keep the form's order, with a build-up
 * into the last chorus when the form has one.
 */
export function fitParts(form: SongForm, seconds: number, bpm: number): SongPart[] {
  const calm = form === "calm_story";
  const n = Math.max(4, Math.round((seconds - 2) / barSeconds({ bpm })));
  const intro = n <= 8 ? 1 : calm ? Math.min(4, Math.floor(n / 4)) : 2;
  const body = n - intro - 1;
  const main: SectionKind = calm ? "verse" : "chorus";
  const out: SongPart[] = [{ kind: "intro", bars: intro }];
  const push = (kind: SectionKind, bars: number) => {
    const last = out.at(-1)!;
    if (last.kind === kind && last.bars + bars <= LIMITS.partBars) last.bars += bars; else out.push({ kind, bars });
  };
  if (body <= 10 || form === "hook" || form === "short_loop") {
    // Loops of 8 bars; a short tail joins the previous loop.
    for (let left = body; left > 0;) {
      const take = left - 8 < 4 ? left : 8;
      out.push({ kind: main, bars: take });
      left -= take;
    }
  } else {
    const end = Math.min(8, body);
    let left = body - end;
    const core = FORMS[form].filter(([k]) => k !== "intro" && k !== "outro");
    if (core.at(-1)?.[0] === "chorus") core.pop();
    const hasBuild = core.some(([k]) => k === "build");
    for (let i = 0; left > 0; i++) {
      const [kind, bars] = core[i % core.length]!;
      const take = left - bars < 4 ? Math.min(left, LIMITS.partBars) : bars;
      push(kind, take);
      left -= take;
    }
    // Lead into the last chorus with a build-up when the form has one.
    const last = out.at(-1)!;
    if (hasBuild && last.kind !== "build" && last.kind !== "intro" && last.bars >= 4) { last.bars -= 2; push("build", 2); }
    out.push({ kind: "chorus", bars: end });
  }
  out.push({ kind: "outro", bars: 1 });
  return out;
}

/** The parts of a song in order (without start bars). */
export function songParts(song: SongShape): SongPart[] {
  if (song.parts) return song.parts.map((p) => ({ ...p, ...(p.mix ? { mix: { ...p.mix } } : {}) }));
  if (!song.length || song.length === "full") return FORMS[song.form].map(([kind, bars]) => ({ kind, bars }));
  return fitParts(song.form, Number(song.length), song.music.bpm);
}

export function arrangement(song: SongShape): SongSection[] {
  let start = 0;
  return songParts(song).map(({ kind, bars, feel, mix }) => {
    const s: SongSection = { kind, bars, startBar: start, ...(feel ? { feel } : {}), ...(mix ? { mix: { ...mix } } : {}) };
    start += bars;
    return s;
  });
}

export const songBars = (song: SongShape): number => songParts(song).reduce((n, p) => n + p.bars, 0);
/** Length including the ring-out of the final chord. */
export const songSeconds = (song: SongShape): number => songBars(song) * barSeconds(song.music) + 2;

export function sectionAt(song: Song, bar: number): SongSection | null {
  return arrangement(song).find((s) => bar >= s.startBar && bar < s.startBar + s.bars) ?? null;
}

export type PartEdit = "longer" | "shorter" | "duplicate" | "remove" | { kind: SectionKind };

/** The song with one part changed, as the maker's own arrangement; null when that is not allowed. */
export function editPart(song: Song, index: number, edit: PartEdit): Song | null {
  const parts = songParts(song);
  const p = parts[index];
  if (!p) return null;
  const step = p.bars <= 4 ? (p.bars < 2 ? 1 : 2) : 4;
  if (edit === "longer") p.bars = Math.min(LIMITS.partBars, p.bars + step);
  else if (edit === "shorter") p.bars = Math.max(1, p.bars - (p.bars <= 2 ? 1 : p.bars <= 4 ? 2 : 4));
  else if (edit === "duplicate") parts.splice(index + 1, 0, { ...p });
  else if (edit === "remove") { if (parts.length <= 1) return null; parts.splice(index, 1); }
  else p.kind = edit.kind;
  return parseSong({ ...song, parts });
}

/** The song with a new tempo (clamped to the style's range); keeps melody and arrangement. */
export function withTempo(song: Song, bpm: number): Song {
  const [lo, hi] = STYLE_INFO[song.music.style].range;
  return parseSong({ ...song, music: { ...song.music, bpm: Math.round(Math.min(hi, Math.max(lo, bpm))) } }) ?? song;
}

const DRUMS = new Set(["kick", "snare", "ghost", "hat", "openhat", "crash"]);
const soften = (events: NoteEvent[], f: number) => events.map((e) => ({ ...e, vel: Math.max(0.02, Math.min(1, e.vel * f)) }));

/** The notes of one bar for its kind of part (before feel and instrument levels). */
function sectionEvents(song: Song, section: SongSection, bar: number): NoteEvent[] {
  const m = song.music;
  const local = bar - section.startBar;
  const calm = song.form === "calm_story";
  switch (section.kind) {
    case "intro":
      // Last intro bar is bar -1 for the composer: that bar has the snare roll into the groove.
      return barEvents(m, "intro", local - section.bars);
    case "verse": {
      const ev = barEvents(m, "main", bar).filter((e) => e.voice !== "stab" && e.voice !== "guitar" && !(e.voice === "crash" && local > 0));
      return calm ? soften(ev.filter((e) => e.voice !== "openhat"), 0.8) : ev;
    }
    case "build": {
      const ev = barEvents(m, "main", bar).filter((e) => DRUMS.has(e.voice) || e.voice === "bass");
      const last = local === section.bars - 1;
      // Snare roll that gets denser and louder towards the chorus.
      const every = last ? 1 : local >= section.bars / 2 ? 2 : 4;
      for (let s = 0; s < STEPS_PER_BAR; s += every) ev.push({ step: s, voice: "snare", midi: [], len: 1, vel: 0.2 + 0.5 * ((local * STEPS_PER_BAR + s) / (section.bars * STEPS_PER_BAR)) });
      if (local === 0) ev.push({ step: 0, voice: "riser", midi: [], len: section.bars * STEPS_PER_BAR, vel: 0.6 });
      return ev;
    }
    case "chorus": {
      const ev = barEvents(m, calm ? "main" : "rush", bar);
      if (local === 0 && !ev.some((e) => e.voice === "crash" && e.step === 0)) ev.push({ step: 0, voice: "crash", midi: [], len: 1, vel: 0.7 });
      return ev;
    }
    case "break": {
      const full = barEvents(m, "main", bar);
      const chord = full.find((e) => e.voice === "pad" || e.voice === "stab" || e.voice === "guitar");
      const bass = full.find((e) => e.voice === "bass");
      const out: NoteEvent[] = soften(full.filter((e) => e.voice === "lead"), 0.6);
      if (chord) out.push({ step: 0, voice: "pad", midi: chord.voice === "guitar" ? chord.midi.map((n) => n + 12) : chord.midi, len: 16, vel: 0.5 });
      if (bass) out.push({ step: 0, voice: "bass", midi: bass.midi, len: 8, vel: 0.5 });
      if (local === section.bars - 1) out.push({ step: 12, voice: "snare", midi: [], len: 1, vel: 0.3 }, { step: 14, voice: "snare", midi: [], len: 1, vel: 0.4 });
      return out;
    }
    case "outro":
      return local === 0 ? outroEvents(m) : [];
  }
}

export const GROUP_OF: Record<NoteEvent["voice"], MixGroup | null> = {
  kick: "drums", snare: "drums", ghost: "drums", hat: "drums", openhat: "drums", crash: "drums",
  bass: "bass", pad: "chords", stab: "chords", guitar: "chords", lead: "melody", sting: "melody", riser: null,
};
export const mixOf = (song: Pick<Song, "mix">): MixLevels => ({ ...DEFAULT_MIX, ...song.mix });

/** A part's feel on top of its notes. */
function withFeel(song: Song, section: SongSection, bar: number, events: NoteEvent[]): NoteEvent[] {
  const local = bar - section.startBar;
  switch (section.feel) {
    case undefined: return events;
    case "soft":
      return soften(events.filter((e) => e.voice !== "openhat" && e.voice !== "ghost" && !(e.voice === "crash" && local > 0) && e.voice !== "riser"), 0.6);
    case "big": {
      // The full "rush" groove for verse and chorus, a crash on every 4th bar, a little louder.
      const ev = section.kind === "verse" || section.kind === "chorus" ? barEvents(song.music, "rush", bar) : events;
      const out = ev.map((e) => ({ ...e, vel: Math.min(1.6, e.vel * 1.15) }));
      if (local % 4 === 0 && section.kind !== "outro" && !out.some((e) => e.voice === "crash" && e.step === 0)) out.push({ step: 0, voice: "crash", midi: [], len: 1, vel: 0.75 });
      return out;
    }
    case "fade": {
      // Each bar a little softer, down to about 15 % in the last bar.
      const f = 1 - 0.85 * ((local + 1) / section.bars);
      return soften(events.filter((e) => !(e.voice === "crash" && local > 0) && e.voice !== "riser"), Math.max(0.15, f));
    }
  }
}

/** The instrument levels of one part: its own levels when it has them, else the song's. */
export const partMix = (song: Pick<Song, "mix">, section: Pick<SongSection, "mix">): MixLevels => section.mix ? { ...section.mix } : mixOf(song);

/** Instrument levels: level 0 removes the group, higher levels play it louder. */
function withMix(song: Song, section: SongSection, events: NoteEvent[]): NoteEvent[] {
  if (!song.mix && !section.mix) return events;
  const mix = partMix(song, section);
  const out: NoteEvent[] = [];
  for (const e of events) {
    const g = GROUP_OF[e.voice];
    const level = g ? mix[g] : 2;
    if (level === 0) continue;
    out.push(level === 2 ? e : { ...e, vel: Math.max(0.02, Math.min(1.8, e.vel * LEVEL_GAIN[level]!)) });
  }
  return out;
}

/**
 * Notes of one bar of the song, or null after the last bar. The sections reuse the game composer:
 * verse = the main groove without chord stabs, chorus = the full "rush" groove (melody an octave up),
 * build = drums and bass with a rising snare roll and a sweep, break = chords, bass and a soft melody.
 * Then the part's feel and the instrument levels are applied.
 */
export function songBarEvents(song: Song, bar: number): NoteEvent[] | null {
  if (bar < 0) return [];
  const section = sectionAt(song, bar);
  if (!section) return null;
  return withMix(song, section, withFeel(song, section, bar, sectionEvents(song, section, bar)));
}

const PART_CODE: Record<SectionKind, string> = { intro: "i", verse: "v", build: "b", chorus: "c", break: "k", outro: "o" };
const CODE_PART = Object.fromEntries(Object.entries(PART_CODE).map(([k, c]) => [c, k])) as Record<string, SectionKind>;
const FEEL_CODE: Record<PartFeel, string> = { soft: "s", big: "g", fade: "f" };
const CODE_FEEL = Object.fromEntries(Object.entries(FEEL_CODE).map(([k, c]) => [c, k])) as Record<string, PartFeel>;

/**
 * Compact share code: `<music code>~<form>[~L<seconds>][~P<parts>][~M<levels>]` (no names or other free
 * text). Parts are kind + bars + optional feel letter + optional `x` and the part's own four levels;
 * levels are four digits (drums, bass, chords, melody).
 */
export function encodeSong(song: Song): string {
  let code = `${encodeMusic(song.music)}~${SONG_FORMS.indexOf(song.form)}`;
  if (song.length && song.length !== "full") code += `~L${song.length}`;
  if (song.parts) code += `~P${song.parts.map((p) => PART_CODE[p.kind] + p.bars + (p.feel ? FEEL_CODE[p.feel] : "") + (p.mix ? `x${MIX_GROUPS.map((g) => p.mix![g]).join("")}` : "")).join("")}`;
  if (song.mix) { const m = mixOf(song); code += `~M${MIX_GROUPS.map((g) => m[g]).join("")}`; }
  return code;
}
export function decodeSong(code: string | null | undefined): Song | null {
  const match = /^([^~]{1,48})~([0-4])(?:~L(15|30|60))?(?:~P((?:[ivbcko]\d{1,2}[sgf]?(?:x[0-4]{4})?){1,24}))?(?:~M([0-4]{4}))?$/.exec(code ?? "");
  if (!match) return null;
  const music = decodeMusic(match[1]);
  const levels = (d: string): MixLevels => Object.fromEntries(MIX_GROUPS.map((g, i) => [g, Number(d[i])])) as MixLevels;
  const parts = match[4] ? [...match[4].matchAll(/([ivbcko])(\d{1,2})([sgf]?)(?:x([0-4]{4}))?/g)].map((m) => ({ kind: CODE_PART[m[1]!]!, bars: Number(m[2]), ...(m[3] ? { feel: CODE_FEEL[m[3]]! } : {}), ...(m[4] ? { mix: levels(m[4]) } : {}) })) : undefined;
  const mix = match[5] ? Object.fromEntries(MIX_GROUPS.map((g, i) => [g, Number(match[5]![i])])) : undefined;
  return music ? parseSong({ v: 1, music, form: SONG_FORMS[Number(match[2])], ...(match[3] ? { length: match[3] } : {}), ...(parts ? { parts } : {}), ...(mix ? { mix } : {}) }) : null;
}

export const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;

export function songLabel(song: Song): string {
  const shape = song.parts ? "eigen opbouw" : FORM_LABEL[song.form].toLowerCase();
  const m = mixOf(song);
  const levels = MIX_GROUPS.filter((g) => m[g] !== 2).map((g) => `${MIX_LABEL[g].toLowerCase()} ${LEVEL_LABEL[m[g]]}`);
  return `${STYLE_INFO[song.music.style].label}, ${song.music.bpm} BPM, ${shape}, ${mmss(Math.round(songSeconds(song)))}${levels.length ? `, ${levels.join(", ")}` : ""}`;
}

/**
 * The song about `seconds` long (10 s to 4 minutes). 15, 30 and 60 use the fitted video lengths; other
 * lengths become the maker's own arrangement fitted to the tempo. Instrument levels and melody stay.
 */
/** The longest song at this tempo: 4 minutes, or fewer at fast tempi (at most 96 bars). */
export const maxSeconds = (bpm: number): number => Math.floor(Math.min(LIMITS.seconds, (LIMITS.bars - 1) * barSeconds({ bpm }) + 2));

export function withDuration(song: Song, seconds: number): Song {
  const s = Math.round(Math.min(maxSeconds(song.music.bpm), Math.max(10, seconds)));
  const next: Song = { ...song };
  delete next.parts; delete next.length;
  if (s === 15 || s === 30 || s === 60) return parseSong({ ...next, length: String(s) }) ?? song;
  return parseSong({ ...next, parts: fitParts(song.form, s, song.music.bpm) }) ?? song;
}
