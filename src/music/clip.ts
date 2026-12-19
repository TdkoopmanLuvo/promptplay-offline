import { z } from "zod";
import { STEPS_PER_BAR, type Voice } from "./compose";
import { arrangement, barSeconds, songBarEvents, songSeconds, type SectionKind, type Song } from "./song";

/**
 * "Muziekvideo": an animated video on a PromptPlay song, made in the browser and kept on the device.
 *
 * This is NOT AI video generation. No model draws frames: the server has no GPU and the local models
 * only write text. The video is an animation of shapes, colours, the maker's own text and (optionally)
 * their own photo, moving on the song's own notes: every kick, snare and crash is known exactly from
 * the composer, so the picture follows the beat without listening to the audio.
 *
 * The plan is a few validated choices (no free code, no URLs); the title is the maker's own short text.
 */

export const CLIP_THEMES = ["neon", "sunset", "ocean", "forest", "space", "mono"] as const;
export type ClipTheme = (typeof CLIP_THEMES)[number];
export const THEME_LABEL: Record<ClipTheme, string> = { neon: "Neon", sunset: "Zonsondergang", ocean: "Oceaan", forest: "Bos", space: "Ruimte", mono: "Zwart-wit" };
/** Background top, background bottom, accent, second accent, text. */
export const THEME_COLORS: Record<ClipTheme, [string, string, string, string, string]> = {
  neon: ["#12002b", "#04001a", "#ff2bd6", "#22e6ff", "#ffffff"],
  sunset: ["#ff7a3d", "#5b1a5e", "#ffd23f", "#ff3d6e", "#fff6e8"],
  ocean: ["#0a4f7a", "#021a33", "#3fe0d0", "#9be7ff", "#eafcff"],
  forest: ["#1f4d2b", "#08160d", "#a6e35b", "#f2d16b", "#f3ffe9"],
  space: ["#0b0b2e", "#000005", "#b48cff", "#ffffff", "#ffffff"],
  mono: ["#1a1a1a", "#000000", "#ffffff", "#9a9a9a", "#ffffff"],
};

export const CLIP_VISUALS = ["bars", "rings", "particles", "waves"] as const;
export type ClipVisual = (typeof CLIP_VISUALS)[number];
export const VISUAL_LABEL: Record<ClipVisual, string> = { bars: "Balken", rings: "Cirkels", particles: "Deeltjes", waves: "Golven" };

export const CLIP_FORMATS = ["9:16", "1:1", "16:9"] as const;
export type ClipFormat = (typeof CLIP_FORMATS)[number];
export const FORMAT_LABEL: Record<ClipFormat, string> = { "9:16": "Staand (TikTok, Reels)", "1:1": "Vierkant", "16:9": "Liggend (YouTube)" };
export const FORMAT_SIZE: Record<ClipFormat, { width: number; height: number }> = {
  "9:16": { width: 720, height: 1280 },
  "1:1": { width: 720, height: 720 },
  "16:9": { width: 1280, height: 720 },
};
export const CLIP_FPS = 30;
export const CLIP_TITLE_MAX = 40;

export const ClipSchema = z.object({
  theme: z.enum(CLIP_THEMES),
  visual: z.enum(CLIP_VISUALS),
  format: z.enum(CLIP_FORMATS),
  /** The maker's own text, shown large at the start and small during the video; may be empty. */
  title: z.string().max(CLIP_TITLE_MAX),
  /** Show the part names (Intro, Refrein, …) while the video plays. */
  showParts: z.boolean(),
}).strict();
export type Clip = z.infer<typeof ClipSchema>;

export const THEME_WORDS: [ClipTheme, RegExp][] = [
  ["neon", /\b(?:neon\w*|club\w*|disco\w*|laser\w*|rave\w*|cyber\w*|glow\w*)\b/iu],
  ["sunset", /\b(?:zonsondergang\w*|sunset|zomer\w*|summer|zonnig\w*|sunny|tropisch\w*|tropical|warm\w*|oranje)\b/iu],
  ["ocean", /\b(?:oceaan|ocean|zee|sea|water\w*|onderwater|golfslag|blauw\w*|blue)\b/iu],
  ["forest", /\b(?:bos|bossen|forest|natuur\w*|nature|jungle|groen\w*|green)\b/iu],
  ["space", /\b(?:ruimte\w*|space|sterren\w*|stars?|galax\w*|heelal|kosmos|cosmic|planeet\w*|nacht\w*|night)\b/iu],
  ["mono", /\b(?:zwart[- ]?wit|black and white|monochro\w*|minimal\w*|strak\w*|grijs)\b/iu],
];
export const VISUAL_WORDS: [ClipVisual, RegExp][] = [
  ["bars", /\b(?:balk\w*|bars?|equalizer\w*|staven|spectrum)\b/iu],
  ["rings", /\b(?:cirkel\w*|circles?|ringen|rings?|rondjes)\b/iu],
  ["particles", /\b(?:deeltjes|particles?|confetti|vonken|sparks?|stippen|dots)\b/iu],
  ["waves", /\b(?:golven|golf|waves?|lijnen|lines?)\b/iu],
];
const FORMAT_WORDS: [ClipFormat, RegExp][] = [
  ["9:16", /\b(?:tiktok\w*|reels?|shorts?|story|stories|staand\w*|verticaal|vertical|9[:x]16)\b/iu],
  ["16:9", /\b(?:youtube|liggend\w*|breed|landscape|horizontaal|16[:x]9)\b/iu],
  ["1:1", /\b(?:vierkant\w*|square|1[:x]1|instagram[- ]?post)\b/iu],
];

/** Does the request ask for a video at all? */
export const wantsVideo = (text: string): boolean => /\b(?:video\w*|clip\w*|filmpje\w*|visual\w*|animatie\w*|tiktok\w*|reels?|shorts?|youtube)\b/iu.test(text.normalize("NFKC"));

/** A plan for the video from the request and the song. Explicit words win; otherwise the song decides. */
export function clipFromRequest(text: string, song: Song): Clip {
  const t = text.normalize("NFKC");
  const m = song.music;
  const byStyle: Record<Song["music"]["style"], [ClipTheme, ClipVisual]> = {
    dance: [m.color === "dark" ? "neon" : "sunset", "bars"],
    funk: ["sunset", "rings"],
    ballad: [m.color === "dark" ? "space" : "ocean", "waves"],
    metal: ["mono", "particles"],
    ambient: ["space", "waves"],
    orchestral: [m.color === "dark" ? "mono" : "forest", "rings"],
    chiptune: ["neon", "bars"],
    rock: ["mono", "particles"],
    hiphop: ["sunset", "bars"],
    lofi: ["ocean", "waves"],
    techno: ["neon", "particles"],
    dnb: ["neon", "bars"],
    synthwave: ["sunset", "rings"],
  };
  const [theme, visual] = byStyle[m.style];
  return {
    theme: THEME_WORDS.find(([, re]) => re.test(t))?.[0] ?? theme,
    visual: VISUAL_WORDS.find(([, re]) => re.test(t))?.[0] ?? visual,
    format: FORMAT_WORDS.find(([, re]) => re.test(t))?.[0] ?? "9:16",
    title: "",
    showParts: false,
  };
}

/** Video file name: no free text from the maker. */
export function clipFileName(song: Pick<Song, "music">, seconds: number, ext: string): string {
  return `promptplay-muziekvideo-${song.music.style}-${song.music.bpm}bpm-${Math.round(seconds)}s.${ext}`;
}

// ── Timeline: when every drum hit happens, from the composer's own notes ─────────────────────────────

export interface Hit { t: number; voice: Voice; vel: number }
export interface ClipTimeline {
  seconds: number;
  beatSec: number;
  hits: Hit[];
  /** Parts of the song (or, in a DJ mix, of the song playing; `label` is then the song's name). */
  sections: { kind: SectionKind; start: number; end: number; feel?: string; label?: string }[];
}

const VISIBLE: ReadonlySet<Voice> = new Set(["kick", "snare", "crash", "bass", "lead"]);

/** Every kick, snare, crash, bass and melody note with its time in seconds (sorted). */
export function clipTimeline(song: Song): ClipTimeline {
  const stepSec = 15 / song.music.bpm;
  const bar = barSeconds(song.music);
  const hits: Hit[] = [];
  for (let b = 0; ; b++) {
    const events = songBarEvents(song, b);
    if (events === null) break;
    for (const e of events) if (VISIBLE.has(e.voice)) hits.push({ t: (b * STEPS_PER_BAR + e.step) * stepSec, voice: e.voice, vel: e.vel });
  }
  hits.sort((a, b) => a.t - b.t);
  const sections = arrangement(song).map((s) => ({ kind: s.kind, start: s.startBar * bar, end: (s.startBar + s.bars) * bar, ...(s.feel ? { feel: s.feel } : {}) }));
  return { seconds: songSeconds(song), beatSec: 60 / song.music.bpm, hits, sections };
}

/** Last hit of these voices at or before t (binary search over the sorted hits). */
function lastHit(tl: ClipTimeline, t: number, voices: ReadonlySet<Voice>): Hit | null {
  let lo = 0, hi = tl.hits.length - 1, at = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (tl.hits[mid]!.t <= t) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  for (let i = at; i >= 0 && t - tl.hits[i]!.t < 2; i--) if (voices.has(tl.hits[i]!.voice)) return tl.hits[i]!;
  return null;
}
const decay = (hit: Hit | null, t: number, halfLife: number) => (hit ? Math.min(1, hit.vel) * Math.pow(0.5, (t - hit.t) / halfLife) : 0);

const KICK = new Set<Voice>(["kick"]);
const SNARE = new Set<Voice>(["snare"]);
const CRASH = new Set<Voice>(["crash"]);
const BASS = new Set<Voice>(["bass"]);
const LEAD = new Set<Voice>(["lead"]);
const SECTION_GLOW: Record<SectionKind, number> = { intro: 0.35, verse: 0.6, build: 0.75, chorus: 1, break: 0.4, outro: 0.3 };

export interface ClipFrame {
  t: number;
  /** 0–1 */
  progress: number;
  beat: number;
  kick: number;
  snare: number;
  crash: number;
  bass: number;
  lead: number;
  section: SectionKind;
  /** The song's name in a DJ mix. */
  label?: string;
  /** 0–1 inside the section; builds use it to rise. */
  sectionProgress: number;
  /** How bright and busy the picture is: per part, lower when a part is soft or fades. */
  glow: number;
}

/** What the picture shows at time t (seconds from the first bar). Pure, so it is the same on every device. */
export function clipFrame(tl: ClipTimeline, t: number): ClipFrame {
  const sec = tl.sections.find((s) => t >= s.start && t < s.end) ?? tl.sections.at(-1)!;
  const sp = Math.max(0, Math.min(1, (t - sec.start) / Math.max(0.001, sec.end - sec.start)));
  let glow = SECTION_GLOW[sec.kind] * (sec.kind === "build" ? 0.6 + 0.4 * sp : 1);
  if (sec.feel === "soft") glow *= 0.6;
  else if (sec.feel === "big") glow = Math.min(1, glow * 1.25);
  else if (sec.feel === "fade") glow *= 1 - 0.8 * sp;
  if (t >= tl.sections.at(-1)!.end) glow *= Math.max(0, 1 - (t - tl.sections.at(-1)!.end) / 2);
  return {
    t,
    progress: Math.max(0, Math.min(1, t / tl.seconds)),
    beat: Math.floor(t / tl.beatSec),
    kick: decay(lastHit(tl, t, KICK), t, 0.09),
    snare: decay(lastHit(tl, t, SNARE), t, 0.07),
    crash: decay(lastHit(tl, t, CRASH), t, 0.35),
    bass: decay(lastHit(tl, t, BASS), t, 0.15),
    lead: decay(lastHit(tl, t, LEAD), t, 0.12),
    section: sec.kind,
    ...(sec.label ? { label: sec.label } : {}),
    sectionProgress: sp,
    glow,
  };
}
