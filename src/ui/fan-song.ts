import { setAdaptivePack } from "@/music/adaptive";
import { artistPackFrom } from "@/music/artist-stems";
import { musicPlayer } from "@/music/player";

/** What a fan game needs to load the maker's song (src/server/fan/store.ts). */
export interface FanSongSource { id: string; artist: string; music: string; bpm: number; files: Record<string, { bytes: number }> }

/**
 * Loads the maker's own song for a fan game into the music player (after unlock). True when it is ready or the
 * game has no song of its own (a photographer's or dancer's game plays its own music); false when it could not
 * be loaded, so the game plays the normal music.
 */
export async function loadFanSong(game: FanSongSource): Promise<boolean> {
  if (!Object.keys(game.files).length) return true;
  try {
    const ctx = musicPlayer().audioContext();
    if (!ctx) return false;
    const decoded: Record<string, AudioBuffer> = {};
    await Promise.all(Object.entries(game.files).map(async ([slot, f]) => {
      const r = await fetch(`/api/fan-public/${game.id}/audio/${slot}?v=${f.bytes}`);
      if (!r.ok) throw new Error("audio");
      decoded[slot] = await musicPlayer().decode(await r.arrayBuffer());
    }));
    const pack = artistPackFrom(ctx, decoded, game.bpm);
    if (!pack.ok) return false;
    setAdaptivePack(game.music, { buffers: pack.buffers, accents: pack.accents, bpm: game.bpm, bars: pack.bars, label: game.artist, artist: true });
    return true;
  } catch { return false; }
}
