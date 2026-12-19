import { musicFromDescription, type MusicStyle } from "./settings";
import { parseSong, songSeconds, withDuration, type Song, type SongForm } from "./song";

/**
 * The PromptPlay house collection: original instrumental songs made by PromptPlay's own composer, for
 * the AI-DJ. Each one is a recipe (style, tempo, key, seed, structure) AND, for the DJ, a finished audio
 * file: scripts/dj-catalog-render.mjs renders every recipe once with the PromptPlay synthesizer and
 * encodes it (AAC and Opus); the server serves those files (app/api/dj/audio). The DJ mixes the audio,
 * not the recipes. No commercial music, no samples, nothing from streaming services, no AI-generated
 * sound. The names are PromptPlay's own titles.
 */

export interface DjTrack {
  id: string;
  name: string;
  /** "house": made by PromptPlay for this collection; "mine": a song the maker saved on this device. */
  source: "house" | "mine";
  song: Song;
}

type Spec = [id: string, name: string, style: MusicStyle, energy: 0 | 1 | 2, color: "bright" | "dark", bpm: number, form: SongForm];
const SPECS: Spec[] = [
  ["h01", "Ochtendlicht", "ballad", 0, "bright", 76, "calm_story"],
  ["h02", "Kustweg", "funk", 0, "bright", 98, "classic"],
  ["h03", "Zonnestraal", "dance", 1, "bright", 120, "classic"],
  ["h04", "Snelweg Zuid", "dance", 2, "bright", 128, "build_drop"],
  ["h05", "Open Dak", "funk", 1, "bright", 106, "hook"],
  ["h06", "Duinpad", "ballad", 1, "bright", 84, "classic"],
  ["h07", "Avondrood", "funk", 1, "dark", 102, "classic"],
  ["h08", "Nachtbus", "dance", 1, "dark", 122, "classic"],
  ["h09", "Neonstad", "dance", 2, "dark", 130, "build_drop"],
  ["h10", "Stormvloed", "metal", 2, "dark", 150, "build_drop"],
  ["h11", "Rode Loper", "metal", 1, "bright", 140, "classic"],
  ["h12", "Maanlicht", "ballad", 0, "dark", 68, "calm_story"],
  ["h13", "Feestfiets", "dance", 2, "bright", 126, "hook"],
  ["h14", "Zomerregen", "funk", 0, "dark", 92, "calm_story"],
  ["h15", "Startschot", "metal", 2, "bright", 160, "hook"],
  ["h16", "Golfslag", "dance", 0, "bright", 116, "calm_story"],
  ["h17", "Tunnelvisie", "dance", 2, "dark", 132, "hook"],
  ["h18", "Zondagmiddag", "funk", 1, "bright", 110, "classic"],
  ["h19", "Nachtwacht", "dance", 0, "dark", 116, "calm_story"],
  ["h20", "Mistbank", "ballad", 1, "dark", 80, "classic"],
  ["h21", "Lichtkogel", "dance", 1, "bright", 124, "build_drop"],
  ["h22", "Asfalt", "metal", 1, "dark", 138, "classic"],
  ["h23", "Sterrenstof", "ambient", 0, "bright", 72, "calm_story"],
  ["h24", "Diepzee", "ambient", 1, "dark", 80, "calm_story"],
  ["h25", "Kasteelpoort", "orchestral", 1, "dark", 96, "build_drop"],
  ["h26", "Zonsopgang Vallei", "orchestral", 0, "bright", 84, "calm_story"],
  ["h27", "Pixelpad", "chiptune", 1, "bright", 140, "classic"],
  ["h28", "Eindbaas", "chiptune", 2, "dark", 150, "build_drop"],
  ["h29", "Garagepoort", "rock", 1, "bright", 124, "classic"],
  ["h30", "Rode Draad", "rock", 2, "dark", 138, "hook"],
  ["h31", "Stoepkrijt", "hiphop", 1, "bright", 90, "classic"],
  ["h32", "Tramlijn 9", "hiphop", 1, "dark", 88, "hook"],
  ["h33", "Regenraam", "lofi", 0, "dark", 76, "calm_story"],
  ["h34", "Zondagkoffie", "lofi", 0, "bright", 82, "classic"],
  ["h35", "Loods 4", "techno", 2, "dark", 132, "build_drop"],
  ["h36", "Zuurstof", "techno", 1, "dark", 128, "classic"],
  ["h37", "Lichtsnelheid", "dnb", 2, "dark", 174, "build_drop"],
  ["h38", "Groene Golf", "dnb", 1, "bright", 172, "classic"],
  ["h39", "Kustlijn 1986", "synthwave", 1, "bright", 104, "classic"],
  ["h40", "Middernachtrit", "synthwave", 1, "dark", 110, "build_drop"],
];

export const HOUSE_TRACKS: DjTrack[] = SPECS.map(([id, name, style, energy, color, bpm, form]) => {
  const base = musicFromDescription(style, `promptplay-huis-${id}`);
  const song = parseSong({ v: 1, music: { ...base, energy, color, bpm }, form });
  if (!song) throw new Error(`Invalid house track ${id}`);
  return { id, name, source: "house" as const, song };
});

export const SOURCE_LABEL: Record<DjTrack["source"], string> = {
  house: "PromptPlay-huisnummer (gemaakt door PromptPlay)",
  mine: "Jouw nummer (op dit apparaat)",
};

/**
 * The arrangement used for a track's audio master: DJ-length, about 2½ minutes (or as long as the song
 * limit allows at fast tempi), so there is room for a mix-in, a body and a mix-out. Same style, tempo,
 * key and melody as the recipe; only the number of repeats of its parts changes.
 */
export const MASTER_SECONDS = 150;
export function masterSong(track: Pick<DjTrack, "song">): Song {
  return songSeconds(track.song) >= MASTER_SECONDS - 10 ? track.song : withDuration(track.song, MASTER_SECONDS);
}
