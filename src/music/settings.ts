import { t } from "@/i18n/lang";
import { z } from "zod";

/**
 * Music for a game: a few light, validated settings. The browser turns them
 * into instrumental music with Web Audio (src/music/player.ts): a composer with
 * fixed rules writes the notes, a synthesizer makes the sound. No AI makes sound;
 * the local AI (or the keyword rules below) only picks these settings. The free mood text is only used on the
 * maker's device to pick these settings; it is never stored or shared.
 */

export const MUSIC_STYLES = [
  "dance", "funk", "ballad", "metal",
  "ambient", "orchestral", "chiptune", "rock", "hiphop", "lofi", "techno", "dnb", "synthwave",
] as const;
export type MusicStyle = (typeof MUSIC_STYLES)[number];

/**
 * `bpm`: the tempi the composer picks for calm, normal and wild music. `range`: every tempo a maker may
 * set by hand (Muziek maken), a little wider, so a dancer can match an exact BPM.
 */
export type StyleGroup = "game" | "electronic" | "band" | "calm";
export const STYLE_GROUP_LABEL: Record<StyleGroup, string> = { game: "Game", get electronic() { return t("Elektronisch", "Electronic"); }, band: "Band", get calm() { return t("Rustig", "Calm"); } };

export const STYLE_INFO: Record<MusicStyle, { label: string; bpm: [min: number, base: number, max: number]; range: [lo: number, hi: number]; group: StyleGroup; sound: string }> = {
  dance: { label: "Dance", bpm: [116, 124, 132], range: [100, 140], group: "electronic", get sound() { return t("four-on-the-floor, offbeat bas, synthstabs", "four-on-the-floor, offbeat bass, synth stabs"); } },
  funk: { label: "Funk", bpm: [96, 104, 114], range: [84, 120], group: "band", get sound() { return t("syncopische bas, ghost notes, korte stabs", "syncopated bass, ghost notes, short stabs"); } },
  ballad: { label: "Ballad", bpm: [64, 72, 82], range: [60, 96], group: "calm", get sound() { return t("zachte pad, ronde bas, lange melodie", "soft pad, round bass, long melody"); } },
  metal: { label: "Metal", bpm: [136, 150, 168], range: [120, 170], group: "band", get sound() { return t("dubbele kick, vervormde synthgitaar", "double kick, distorted synth guitar"); } },
  ambient: { label: "Ambient", bpm: [64, 72, 84], range: [60, 96], group: "calm", get sound() { return t("zwevende klanken, belletjes, (bijna) geen drums", "floating sounds, bells, (almost) no drums"); } },
  orchestral: { get label() { return t("Orkestraal", "Orchestral"); }, bpm: [80, 92, 112], range: [66, 130], group: "game", get sound() { return t("synth-strijkers, koper-stoten, pauken", "synth strings, brass hits, timpani"); } },
  chiptune: { label: "Chiptune", bpm: [120, 140, 156], range: [100, 170], group: "game", get sound() { return t("8-bit pulsgolven, arpeggio's, ruisdrums", "8-bit pulse waves, arpeggios, noise drums"); } },
  rock: { label: "Rock", bpm: [112, 126, 144], range: [96, 160], group: "band", get sound() { return t("rechte beat, powerchords op synthgitaar", "straight beat, power chords on synth guitar"); } },
  hiphop: { label: "Hiphop", bpm: [84, 90, 96], range: [76, 104], group: "electronic", get sound() { return t("boom-bap met swing, 808-bas, keys", "boom-bap with swing, 808 bass, keys"); } },
  lofi: { label: "Lo-fi", bpm: [70, 78, 88], range: [64, 96], group: "calm", get sound() { return t("loom met swing, jazzy septiemakkoorden, gedempt", "lazy with swing, jazzy seventh chords, muted"); } },
  techno: { label: "Techno", bpm: [126, 132, 138], range: [120, 145], group: "electronic", get sound() { return t("harde kick, acid-bas, 16e hihats", "hard kick, acid bass, 16th hi-hats"); } },
  dnb: { label: "Drum & bass", bpm: [168, 172, 176], range: [160, 180], group: "electronic", get sound() { return t("snelle breakbeat, brede reese-bas", "fast breakbeat, wide reese bass"); } },
  synthwave: { label: "Synthwave", bpm: [96, 104, 116], range: [84, 124], group: "game", get sound() { return t("jaren-80 synths, rollende octaafbas", "80s synths, rolling octave bass"); } },
};

/**
 * The melody's sound, on top of the style's own: four synthesizer colours. No real or sampled
 * instruments: "toetsen" is a synth that sounds a bit like an electric piano, and so on.
 */
export const LEAD_SOUNDS = ["bell", "flute", "keys", "pluck"] as const;
export type LeadSound = (typeof LEAD_SOUNDS)[number];
export const LEAD_LABEL: Record<LeadSound, string> = { bell: "Synth-klokjes", flute: "Synth-fluit", keys: "Synth-toetsen", pluck: "Synth-pluk" };
const LEAD_CODE: Record<LeadSound, string> = { bell: "b", flute: "f", keys: "k", pluck: "p" };
const CODE_LEAD = Object.fromEntries(Object.entries(LEAD_CODE).map(([k, c]) => [c, k])) as Record<string, LeadSound>;

export const MusicSettingsSchema = z
  .object({
    v: z.literal(1),
    style: z.enum(MUSIC_STYLES),
    bpm: z.int().min(60).max(180),
    seed: z.int().min(0).max(2_147_483_647),
    /** 0 calm, 1 normal, 2 wild. */
    energy: z.int().min(0).max(2),
    /** Minor ("dark") or major ("bright") harmony. */
    color: z.enum(["bright", "dark"]),
    /** Key: semitones above C. */
    root: z.int().min(0).max(11),
    /** Game music after the round: "loop" keeps a quiet end-screen loop playing; absent = silence after the closing chord. */
    end: z.literal("loop").optional(),
    /** The melody's sound; absent = the style's own lead. */
    lead: z.enum(LEAD_SOUNDS).optional(),
  })
  .refine((m) => m.bpm >= STYLE_INFO[m.style].range[0] && m.bpm <= STYLE_INFO[m.style].range[1], { message: "Tempo outside style range" });

export type MusicSettings = z.infer<typeof MusicSettingsSchema>;

export function parseMusic(input: unknown): MusicSettings | null {
  const r = MusicSettingsSchema.safeParse(input);
  return r.success ? r.data : null;
}

const CALM = ["rustig", "kalm", "chill", "zacht", "dromerig", "slaap", "relax", "langzaam", "traag", "calm", "slow", "soft", "dreamy", "sleepy", "peaceful", "lazy"];
const WILD = ["snel", "wild", "energiek", "hard", "hype", "episch", "spannend", "gek", "knallen", "race", "fast", "energetic", "epic", "intense", "crazy", "loud", "party", "turbo"];
const DARK = ["donker", "eng", "griezel", "mysterie", "spannend", "boos", "nacht", "storm", "verdrietig", "duister", "dark", "scary", "spooky", "creepy", "tense", "angry", "night", "sad", "mystery", "evil"];
const BRIGHT = ["vrolijk", "blij", "zonnig", "zomer", "grappig", "feest", "happy", "sunny", "fun", "funny", "cheerful", "summer", "bright", "joy", "cute", "lief"];

const hits = (text: string, words: string[]) => words.filter((w) => text.includes(w)).length;

/** FNV-1a, so the same style and description always give the same music. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h & 0x7fffffff;
}

/**
 * Turn a style and an optional short mood description into settings. Keyword
 * based and transparent: tempo follows energy words, harmony follows mood words.
 */
export function musicFromDescription(style: MusicStyle, description = "", variation = 0): MusicSettings {
  const text = description.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N} ]/gu, " ").slice(0, 200);
  const calm = hits(text, CALM);
  const wild = hits(text, WILD);
  const dark = hits(text, DARK);
  const bright = hits(text, BRIGHT);
  const calmByNature = style === "ballad" || style === "ambient" || style === "lofi";
  const energy = wild > calm ? 2 : calm > wild ? 0 : calmByNature ? 0 : 1;
  const defaultDark = style === "metal" || style === "dance" || style === "techno" || style === "dnb" || style === "synthwave" || style === "hiphop";
  const color = dark > bright ? "dark" : bright > dark ? "bright" : defaultDark ? "dark" : "bright";
  const [min, base, max] = STYLE_INFO[style].bpm;
  const bpm = energy === 2 ? max - 2 : energy === 0 ? min + 2 : base;
  const seed = hash(`${style}|${text.trim().replace(/\s+/g, " ")}|${variation}`);
  return { v: 1, style, bpm, seed, energy, color, root: seed % 12 };
}

/** Compact form for share links: `funk.104.123456.1b.7`. */
export function encodeMusic(m: MusicSettings): string {
  return `${m.style}.${m.bpm}.${m.seed}.${m.energy}${m.color === "dark" ? "d" : "b"}.${m.root}${m.end === "loop" ? ".l" : ""}${m.lead ? `.i${LEAD_CODE[m.lead]}` : ""}`;
}

export function decodeMusic(code: string | null | undefined): MusicSettings | null {
  const match = /^([a-z]{3,10})\.(\d{2,3})\.(\d{1,10})\.([0-2])([db])\.(\d{1,2})(\.l)?(?:\.i([bfkp]))?$/.exec(code ?? "");
  if (!match) return null;
  return parseMusic({ v: 1, style: match[1], bpm: Number(match[2]), seed: Number(match[3]), energy: Number(match[4]), color: match[5] === "d" ? "dark" : "bright", root: Number(match[6]), ...(match[7] ? { end: "loop" } : {}), ...(match[8] ? { lead: CODE_LEAD[match[8]] } : {}) });
}

export function musicLabel(m: MusicSettings): string {
  const energy = [t("rustig", "calm"), t("normaal", "normal"), t("wild", "wild")][m.energy];
  return `${STYLE_INFO[m.style].label}, ${m.bpm} BPM, ${energy}, ${m.color === "dark" ? t("donker", "dark") : t("vrolijk", "bright")}${m.lead ? `, ${t("melodie", "melody")}: ${LEAD_LABEL[m.lead].toLowerCase()}` : ""}`;
}
