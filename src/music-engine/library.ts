import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { MusicSettingsSchema, type MusicSettings } from "@/music/settings";
import { WorkerReportSchema } from "./contract";
import { modelClearance, usableFor, type Purpose } from "./registry";

/**
 * The AI soundtrack library: ready-made adaptive packs (three layers, fill, ending), one per style and mood,
 * made in advance on the music computer (worker/music/make-library.mjs) and copied to the server. The server
 * only stores and serves them: no model, GPU or extra memory on the web server, and no waiting for players.
 *
 * Files live in `$PROMPTPLAY_DATA_DIR/music-library/` next to `manifest.json`. Every entry is checked
 * (schema, file name, size) before it is offered; the license gate applies like for the job queue.
 */
const PackSchema = WorkerReportSchema.shape.pack.unwrap();

export const LibraryEntrySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]{2,20}-(bright|dark)$/u),
    label: z.string().min(2).max(60),
    music: MusicSettingsSchema,
    model: z.string().regex(/^[a-z0-9.-]{2,60}$/u),
    pack: PackSchema,
    file: z.string().regex(/^[a-z0-9-]{2,40}\.(flac|wav)$/u),
    format: z.enum(["flac", "wav"]),
    bytes: z.int().min(44).max(40 * 1024 * 1024),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
    made: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    seconds: z.number().min(0).max(36_000).optional(),
    device: z.string().max(40).optional(),
  })
  .refine((e) => e.file === `${e.id}.${e.format}`, { message: "file name must be <id>.<format>" });
export type LibraryEntry = z.infer<typeof LibraryEntrySchema>;

type Env = Record<string, string | undefined>;
const g = globalThis as { __ppMusicLibrary?: { dir: string; mtime: number; entries: LibraryEntry[] } };

export const libraryDir = (env: Env = process.env) => join(env.PROMPTPLAY_DATA_DIR || join(process.cwd(), ".data"), "music-library");

/** Purpose of the music engine from the environment (same switch as engineStatus); null = off. */
function purposeOf(env: Env): Purpose | null {
  const mode = (env.PROMPTPLAY_MUSIC_ENGINE ?? "off").toLowerCase();
  return mode === "evaluation" ? "evaluation" : mode === "commercial" ? "commercial" : null;
}

/** Valid entries whose file is there with the stated size. Reloaded when manifest.json changes. */
export function libraryEntries(env: Env = process.env, dir = libraryDir(env)): LibraryEntry[] {
  const purpose = purposeOf(env);
  if (!purpose) return [];
  let mtime: number;
  try { mtime = statSync(join(dir, "manifest.json")).mtimeMs; } catch { return []; }
  const cached = g.__ppMusicLibrary;
  let entries: LibraryEntry[];
  if (cached && cached.dir === dir && cached.mtime === mtime) entries = cached.entries;
  else {
    entries = [];
    try {
      const raw = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { entries?: unknown[] };
      const seen = new Set<string>();
      for (const item of raw.entries ?? []) {
        const r = LibraryEntrySchema.safeParse(item);
        if (!r.success || seen.has(r.data.id)) continue;
        try { if (statSync(join(dir, r.data.file)).size !== r.data.bytes) continue; } catch { continue; }
        seen.add(r.data.id);
        entries.push(r.data);
      }
    } catch { entries = []; }
    g.__ppMusicLibrary = { dir, mtime, entries };
  }
  // The license gate: an entry from a model that is not cleared for this purpose is never offered.
  return entries.filter((e) => modelClearance(e.model) !== "blocked" && usableFor(e.model, purpose));
}

export function libraryEntry(id: string, env: Env = process.env, dir = libraryDir(env)): LibraryEntry | null {
  return libraryEntries(env, dir).find((e) => e.id === id) ?? null;
}

export function libraryAudio(entry: LibraryEntry, env: Env = process.env, dir = libraryDir(env)): Buffer | null {
  try { return readFileSync(join(dir, entry.file)); } catch { return null; }
}

/** The game's music with a library pack's groove (style, tempo, seed, key, mood), keeping the game's own choices. */
export function musicWithLibrary(entry: LibraryEntry, current: MusicSettings | null): MusicSettings {
  return { ...entry.music, ...(current?.end ? { end: current.end } : {}), ...(current?.lead ? { lead: current.lead } : {}) };
}

/** Does a library pack belong to exactly these music settings (as a room plays them)? */
export function libraryMatches(entry: LibraryEntry, m: MusicSettings): boolean {
  return entry.music.style === m.style && entry.music.bpm === m.bpm && entry.music.seed === m.seed && entry.music.root === m.root && entry.music.color === m.color;
}
