import { z } from "zod";
import { LEAD_SOUNDS, MUSIC_STYLES, type MusicSettings } from "@/music/settings";
import { arrangement, barSeconds, mixOf, SECTION_KINDS, PART_FEELS, songSeconds, type Song } from "@/music/song";

/**
 * The contract between PromptPlay and any music generator ("engine"), version 1.
 *
 * PromptPlay never sends a model a prompt or a user's own words. It sends this neutral, fully structured
 * description of a song: style, tempo, key, length, sections, instrument levels and melody sound, all from
 * fixed lists. Each generator backend translates it into whatever its model needs (worker/backends/*).
 * That is what makes the model replaceable: a new model is a new backend, PromptPlay does not change.
 */
export const ENGINE_PROTOCOL = 1;

/** Longest AI audio in the preview (seconds). The composer itself goes up to 4 minutes. */
export const AI_AUDIO_MAX_SECONDS = 120;
export const AI_AUDIO_MIN_SECONDS = 10;

const Level = z.int().min(0).max(4);
const Mix = z.object({ drums: Level, bass: Level, chords: Level, melody: Level }).strict();

export const AudioSectionSchema = z
  .object({
    kind: z.enum(SECTION_KINDS),
    start: z.number().min(0).max(AI_AUDIO_MAX_SECONDS),
    length: z.number().positive().max(AI_AUDIO_MAX_SECONDS),
    feel: z.enum(PART_FEELS).optional(),
    mix: Mix.optional(),
  })
  .strict();

export const AudioSongSpecSchema = z
  .object({
    v: z.literal(ENGINE_PROTOCOL),
    style: z.enum(MUSIC_STYLES),
    energy: z.int().min(0).max(2),
    mood: z.enum(["bright", "dark"]),
    bpm: z.int().min(40).max(200),
    /** Tonic as a pitch class, 0 = C. */
    root: z.int().min(0).max(11),
    seconds: z.number().min(AI_AUDIO_MIN_SECONDS).max(AI_AUDIO_MAX_SECONDS),
    sections: z.array(AudioSectionSchema).min(1).max(24),
    mix: Mix,
    lead: z.enum(LEAD_SOUNDS).optional(),
    /** Seed for the generator's noise: the same spec and seed give the same audio on the same backend. */
    seed: z.int().min(0).max(4_294_967_295),
  })
  .strict();
export type AudioSongSpec = z.infer<typeof AudioSongSpecSchema>;

/** What a fragment re-make should change. Fixed choices; never free text. */
export const REPAINT_CHANGES = ["variation", "calmer", "bigger"] as const;
export type RepaintChange = (typeof REPAINT_CHANGES)[number];
export const REPAINT_LABEL: Record<RepaintChange, string> = { variation: "Andere variant", calmer: "Rustiger", bigger: "Groter" };

/** Loop lengths (bars) for an adaptive game soundtrack. */
export const ADAPTIVE_BARS = [8, 12, 16] as const;
/** Intensity layers of an adaptive soundtrack, in pack order. */
export const ADAPTIVE_LAYERS = ["calm", "normal", "intense"] as const;
export type AdaptiveLayer = (typeof ADAPTIVE_LAYERS)[number];
/** One-shot accents for game moments, in pack order after the layers: a fill into a moment, an ending phrase. */
export const ADAPTIVE_ACCENTS = ["fill", "ending"] as const;
export type AdaptiveAccent = (typeof ADAPTIVE_ACCENTS)[number];

export const AudioJobInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("song"), spec: AudioSongSpecSchema }).strict(),
  z
    .object({
      kind: z.literal("repaint"),
      spec: AudioSongSpecSchema,
      /** Only this part is made again; outside it the source audio is kept. */
      start: z.number().min(0).max(AI_AUDIO_MAX_SECONDS),
      end: z.number().min(1).max(AI_AUDIO_MAX_SECONDS),
      change: z.enum(REPAINT_CHANGES),
    })
    .strict()
    .refine((x) => x.end - x.start >= 2 && x.end <= x.spec.seconds + 0.5, { message: "fragment of at least 2 s inside the song" }),
  /** A game soundtrack in three intensity layers that run in step, as one seamless loop of whole bars. */
  z.object({ kind: z.literal("adaptive"), spec: AudioSongSpecSchema, bars: z.union(ADAPTIVE_BARS.map((b) => z.literal(b)) as [z.ZodLiteral<8>, z.ZodLiteral<12>, z.ZodLiteral<16>]) }).strict(),
]);
export type AudioJobInput = z.infer<typeof AudioJobInputSchema>;

/** What a worker reports with a finished job (no audio here; the audio is the request body). */
export const WorkerReportSchema = z
  .object({
    backend: z.string().regex(/^[a-z0-9.-]{2,40}$/u),
    model: z.string().regex(/^[a-z0-9.-]{2,60}$/u),
    device: z.string().regex(/^[A-Za-z0-9 ._-]{1,40}$/u),
    seconds: z.number().min(0).max(700),
    timings: z.record(z.string().regex(/^[a-z_]{1,20}$/u), z.number().min(0).max(3600)).refine((t) => Object.keys(t).length <= 10),
    peakMemoryMb: z.number().min(0).max(1_000_000).optional(),
    offline: z.boolean().optional(),
    /** Adaptive soundtrack: how the layers are laid out in the WAV and how well they matched the base. */
    pack: z
      .object({
        layers: z.tuple([z.literal("calm"), z.literal("normal"), z.literal("intense")]),
        layerFrames: z.int().min(1).max(48_000 * 120),
        rate: z.int().min(22_050).max(48_000),
        channels: z.int().min(1).max(2),
        bpm: z.number().min(40).max(200),
        bars: z.int().min(2).max(32),
        checks: z.record(z.enum(["calm", "normal", "intense"]), z.record(z.string().regex(/^[a-zA-Z]{1,12}$/u), z.union([z.number(), z.boolean(), z.string().max(12)]))),
        /** Which recording plays which role (the worker orders them by measured energy). */
        roles: z.record(z.enum(["calm", "normal", "intense"]), z.enum(["calm", "normal", "intense"])).optional(),
        /** "stems": calm = an extracted melodic part, intense = mix + extracted drums; "rearrange": cover variants. */
        method: z.enum(["stems", "rearrange"]).optional(),
        /** Accents that passed the worker's check, with their length; they follow the layers in ADAPTIVE_ACCENTS order. */
        accents: z.object({ fill: z.int().min(1).max(48_000 * 8).optional(), ending: z.int().min(1).max(48_000 * 16).optional() }).strict().optional(),
        accentChecks: z.partialRecord(z.enum(ADAPTIVE_ACCENTS), z.record(z.string().regex(/^[a-zA-Z]{1,12}$/u), z.union([z.number(), z.boolean(), z.string().max(12)]))).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type WorkerReport = z.infer<typeof WorkerReportSchema>;

/**
 * A player's own rating of an AI soundtrack, sent only after they ticked "deel anoniem" (consent: true).
 * Fixed fields only: no free text, nothing about the player. `heard` = seconds per layer in the round,
 * `accents` = how often a fill and an ending played.
 */
export const MusicFeedbackSchema = z
  .object({
    consent: z.literal(true),
    rating: z.int().min(1).max(5),
    heard: z.object({ calm: z.int().min(0).max(3600), normal: z.int().min(0).max(3600), intense: z.int().min(0).max(3600) }).strict().optional(),
    accents: z.object({ fill: z.int().min(0).max(200), ending: z.int().min(0).max(20) }).strict().optional(),
  })
  .strict();
export type MusicFeedback = z.infer<typeof MusicFeedbackSchema>;

/**
 * The neutral spec for a composer song: its sections with their times, levels and sound. Longer songs are
 * cut at AI_AUDIO_MAX_SECONDS (sections after that are dropped, the last one shortened).
 */
export function specFromSong(song: Song, seed = song.music.seed >>> 0): AudioSongSpec {
  const bar = barSeconds(song.music);
  const total = Math.min(AI_AUDIO_MAX_SECONDS, Math.max(AI_AUDIO_MIN_SECONDS, Math.round(songSeconds(song) - 2)));
  const sections = arrangement(song)
    .map((s) => ({ kind: s.kind, start: Math.round(s.startBar * bar * 10) / 10, length: Math.round(s.bars * bar * 10) / 10, ...(s.feel ? { feel: s.feel } : {}), ...(s.mix ? { mix: s.mix } : {}) }))
    .filter((s) => s.start < total)
    .map((s) => ({ ...s, length: Math.max(0.1, Math.min(s.length, Math.round((total - s.start) * 10) / 10)) }));
  return AudioSongSpecSchema.parse({
    v: ENGINE_PROTOCOL,
    style: song.music.style,
    energy: song.music.energy,
    mood: song.music.color,
    bpm: song.music.bpm,
    root: song.music.root,
    seconds: total,
    sections,
    mix: mixOf(song),
    ...(song.music.lead ? { lead: song.music.lead } : {}),
    seed: seed >>> 0,
  });
}

/** The neutral spec for a game's music settings: one steady groove for an adaptive soundtrack of `bars` bars. */
export function specForGameMusic(m: MusicSettings, bars: (typeof ADAPTIVE_BARS)[number]): AudioSongSpec {
  const seconds = Math.round(((bars * 4 * 60) / m.bpm) * 10) / 10;
  return AudioSongSpecSchema.parse({
    v: ENGINE_PROTOCOL,
    style: m.style,
    energy: m.energy,
    mood: m.color,
    bpm: m.bpm,
    root: m.root,
    seconds: Math.max(AI_AUDIO_MIN_SECONDS, Math.min(AI_AUDIO_MAX_SECONDS, seconds)),
    sections: [{ kind: "verse", start: 0, length: Math.max(AI_AUDIO_MIN_SECONDS, Math.min(AI_AUDIO_MAX_SECONDS, seconds)) }],
    mix: { drums: 2, bass: 2, chords: 2, melody: 2 },
    ...(m.lead ? { lead: m.lead } : {}),
    seed: m.seed >>> 0,
  });
}

/** Bars for an adaptive loop: about 16–30 seconds of music. */
export function adaptiveBarsFor(bpm: number): (typeof ADAPTIVE_BARS)[number] {
  const bar = 240 / bpm;
  return bar * 16 <= 32 ? 16 : bar * 12 <= 32 ? 12 : 8;
}
