/**
 * An artist's own song as the game's soundtrack that moves with the game (3 Dec 2026, artist pitch).
 *
 * The artist bounces three versions of the same part of a song from their own project, all starting on the
 * first beat of a bar: calm (e.g. only guitar and vocals), normal (the full mix) and intense (full mix plus
 * extra drums or a solo). Optionally a fill (one bar into a big moment) and an ending. The browser decodes them,
 * cuts the layers to the same whole number of bars and hands them to the same player as the AI packs. The
 * files never leave the device: nothing is uploaded, and the pack is not shared with a live room.
 *
 * With only one file (the full mix), that file is used for all three layers: the game still switches on the
 * beat and still uses the fill and ending, it just has no quieter or louder version.
 */
import { t } from "@/i18n/lang";

export const ARTIST_LAYERS = ["calm", "normal", "intense"] as const;
export type ArtistLayer = (typeof ARTIST_LAYERS)[number];

export const MIN_BARS = 2;
export const MAX_BARS = 64;
export const MIN_BPM = 50;
export const MAX_BPM = 220;

export type ArtistPlan =
  | { ok: true; bars: number; frames: number; sources: Record<ArtistLayer, ArtistLayer>; notes: string[] }
  | { ok: false; message: string };

export const barFrames = (bpm: number, rate: number) => Math.round(((4 * 60) / bpm) * rate);

/**
 * How the artist's files become a pack: which file plays as which layer and how many whole bars all layers
 * share. `lengths` are frame counts per layer (missing layers absent). Pure, so it can be tested without audio.
 */
export function planArtistPack(lengths: Partial<Record<ArtistLayer, number>>, bpm: number, rate: number): ArtistPlan {
  if (!Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) {
    return { ok: false, message: t(`Vul het tempo van je nummer in (${MIN_BPM}–${MAX_BPM} BPM).`, `Enter the tempo of your song (${MIN_BPM}–${MAX_BPM} BPM).`) };
  }
  const given = ARTIST_LAYERS.filter((l) => (lengths[l] ?? 0) > 0);
  if (!given.length) return { ok: false, message: t("Kies minstens één bestand: de volledige mix.", "Choose at least one file: the full mix.") };
  const sources = {} as Record<ArtistLayer, ArtistLayer>;
  const notes: string[] = [];
  const normal: ArtistLayer = lengths.normal ? "normal" : lengths.intense ? "intense" : "calm";
  sources.normal = normal;
  sources.calm = lengths.calm ? "calm" : normal;
  sources.intense = lengths.intense ? "intense" : normal;
  if (given.length === 1) notes.push(t("Eén bestand: alle drie de lagen gebruiken dezelfde mix.", "One file: all three layers use the same mix."));
  else {
    if (!lengths.calm) notes.push(t("Geen rustige versie: bij de start speelt de normale mix.", "No calm version: the normal mix plays at the start."));
    if (!lengths.intense) notes.push(t("Geen intense versie: bij spannende momenten speelt de normale mix.", "No intense version: the normal mix plays at big moments."));
  }
  const bar = barFrames(bpm, rate);
  const shortest = Math.min(...given.map((l) => lengths[l]!));
  const bars = Math.min(MAX_BARS, Math.floor(shortest / bar));
  if (bars < MIN_BARS) {
    return { ok: false, message: t(`De bestanden zijn te kort voor ${MIN_BARS} maten op ${bpm} BPM. Klopt het tempo?`, `The files are too short for ${MIN_BARS} bars at ${bpm} BPM. Is the tempo right?`) };
  }
  const longest = Math.max(...given.map((l) => lengths[l]!));
  if (given.length > 1 && longest - shortest > bar) {
    notes.push(t(`De versies zijn niet even lang; alle lagen worden ${bars} maten.`, `The versions differ in length; all layers become ${bars} bars.`));
  }
  if (Math.floor(shortest / bar) > MAX_BARS) notes.push(t(`Alleen de eerste ${MAX_BARS} maten worden gebruikt.`, `Only the first ${MAX_BARS} bars are used.`));
  return { ok: true, bars, frames: bars * bar, sources, notes };
}

/** A rough tempo guess from a loop's length: the BPM in range that makes it a whole number of bars (4, 8, 16, …). */
export function guessBpm(frames: number, rate: number): number | null {
  const sec = frames / rate;
  for (const bars of [8, 16, 4, 32, 12, 24, 2, 64]) {
    const bpm = (bars * 4 * 60) / sec;
    if (bpm >= 70 && bpm <= 180) return Math.round(bpm * 10) / 10;
  }
  return null;
}

/** The first `frames` frames of a buffer (or the whole buffer when shorter), as a new buffer. */
export function cutBuffer(ctx: BaseAudioContext, b: AudioBuffer, frames: number): AudioBuffer {
  const n = Math.min(frames, b.length);
  const out = ctx.createBuffer(b.numberOfChannels, n, b.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).subarray(0, n), c);
  return out;
}

export const ARTIST_RIGHTS = "The artist's own recording, loaded on their own device and confirmed by them to be theirs to use. Not AI-generated.";

/** The artist's original files per game music code, kept in this page's memory so they can be published to fans. */
export type ArtistSource = { files: Partial<Record<ArtistLayer | "fill" | "ending", File>>; bpm: number };
const sources = new Map<string, ArtistSource>();
export const setArtistSource = (code: string, s: ArtistSource | null) => { if (s) sources.set(code, s); else sources.delete(code); };
export const artistSourceFor = (code: string): ArtistSource | null => sources.get(code) ?? null;

/**
 * Builds the adaptive pack from decoded audio (shared by the maker's page and the fan page): same plan, same cut.
 * Returns the pack fields or the plan's message.
 */
export function artistPackFrom(ctx: BaseAudioContext, decoded: Partial<Record<ArtistLayer | "fill" | "ending", AudioBuffer>>, bpm: number):
  | { ok: true; buffers: AudioBuffer[]; accents: { fill?: AudioBuffer; ending?: AudioBuffer }; bars: number; notes: string[] }
  | { ok: false; message: string } {
  const lengths = Object.fromEntries(ARTIST_LAYERS.filter((l) => decoded[l]).map((l) => [l, decoded[l]!.length]));
  const rate = decoded.normal?.sampleRate ?? ctx.sampleRate;
  const plan = planArtistPack(lengths, bpm, rate);
  if (!plan.ok) return plan;
  return {
    ok: true,
    buffers: ARTIST_LAYERS.map((l) => cutBuffer(ctx, decoded[plan.sources[l]]!, plan.frames)),
    accents: { ...(decoded.fill ? { fill: decoded.fill } : {}), ...(decoded.ending ? { ending: decoded.ending } : {}) },
    bars: plan.bars,
    notes: plan.notes,
  };
}
