/** Ready-made music ideas for the home page (kept apart so the music page does not load the game plans). */

export interface MusicPreset { id: string; label: string; prompt: string }

export const MUSIC_PRESETS: readonly MusicPreset[] = [
  { id: "tiktok", label: "Beat voor een TikTok-dans", prompt: "Een dansbare hook voor een TikTok-dans" },
  { id: "video", label: "Muziek onder een video", prompt: "Achtergrondmuziek voor een korte video" },
  { id: "intro", label: "Rustige intro", prompt: "Een rustige intro voor mijn eerste nummer" },
  { id: "metal", label: "Metal met een drop", prompt: "Spannende metal met een grote drop" },
];

/** The music page link for a preset: the idea travels in the #fragment (never in server logs). */
export const musicPresetHref = (p: MusicPreset) => `/music#idee=${encodeURIComponent(p.prompt)}`;

/** How long the music page lets the local AI think for a preset before fixed rules decide (ms). */
export const MUSIC_PRESET_AI_BUDGET_MS = 6_000;
