import type { UnsupportedItem } from "@/ai/envelope";
import { locallyValidSpec } from "@/pipeline/local-check";
import type { GameSpec } from "@/spec/schema";
import type { PlaytestSummary } from "@/pipeline/run";
import { parseMusic, type MusicSettings } from "@/music/settings";

/**
 * Local version history of validated games. Undo restores a previous
 * validated version without calling the AI. Prompts are not stored.
 */
export interface Version {
  id: number;
  spec: GameSpec;
  summary: string;
  assumptions: string[];
  unsupported: UnsupportedItem[];
  changes: string[];
  /** Requested mechanics that are not in this game (create only; absent in older saved games). */
  missing?: string[];
  /** What the bot test found for this version (absent in older saved games). */
  playtest?: PlaytestSummary;
  kind: "created" | "modified";
}

export interface History {
  versions: Version[];
  index: number; // current version; -1 when empty
  /** Music chosen for this game. Belongs to the game, so it stays through changes, undo and redo. */
  music?: MusicSettings | null;
}

/** Current version plus at least 5 undo steps (we keep 10). */
export const MAX_UNDO = 10;

export const emptyHistory = (): History => ({ versions: [], index: -1 });

export const current = (h: History): Version | null => h.versions[h.index] ?? null;

export function push(h: History, v: Omit<Version, "id">): History {
  const kept = h.versions.slice(0, h.index + 1);
  const id = (kept.at(-1)?.id ?? 0) + 1;
  const versions = [...kept, { ...v, id }].slice(-(MAX_UNDO + 1));
  return { ...h, versions, index: versions.length - 1 };
}

/** Start a new game: history restarts from the new creation (with the chosen music, if any). */
export function reset(v: Omit<Version, "id">, music: MusicSettings | null = null): History {
  return withMusic(push(emptyHistory(), v), music);
}

export function withMusic(h: History, music: MusicSettings | null): History {
  const { music: _old, ...rest } = h;
  return music ? { ...rest, music } : rest;
}

export const canUndo = (h: History) => h.index > 0;
export const canRedo = (h: History) => h.index >= 0 && h.index < h.versions.length - 1;
export const undo = (h: History): History => (canUndo(h) ? { ...h, index: h.index - 1 } : h);
export const redo = (h: History): History => (canRedo(h) ? { ...h, index: h.index + 1 } : h);

const STORAGE_KEY = "promptplay.history.v1";

export function saveHistory(h: History): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(h));
    return true;
  } catch {
    return false;
  }
}

/** Re-validate a stored history; any version that fails the local re-check is dropped. */
function parseHistory(raw: History | null | undefined): History {
  if (!raw || !Array.isArray(raw.versions)) return emptyHistory();
  const music = parseMusic(raw.music);
  const extra = music ? { music } : {};
  // Re-validate every stored version and keep the *parsed* spec, so games saved by an
  // older version get today's defaults (e.g. enemies: [], players.attack: null).
  const versions = raw.versions
    .flatMap((v) => {
      const spec = v ? locallyValidSpec(v.spec) : null;
      return spec ? [{ ...v, spec }] : [];
    })
    .slice(-(MAX_UNDO + 1));
  if (versions.length !== raw.versions.length) return versions.length ? { versions, index: versions.length - 1, ...extra } : emptyHistory();
  const index = Math.min(Math.max(raw.index, 0), versions.length - 1);
  return versions.length ? { versions, index, ...extra } : emptyHistory();
}

/** Load history; any version that fails the local re-check is dropped. */
export function loadHistory(): History {
  try {
    return parseHistory(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as History | null);
  } catch {
    return emptyHistory();
  }
}

/**
 * Games put aside with "Start a new game", newest first, each with its own versions.
 * Kept in this browser only, like the history itself.
 */
export interface SavedGame {
  savedAt: number;
  history: History;
}

export const MAX_SAVED = 5;
const SAVED_KEY = "promptplay.saved.v1";

/** Puts the current game (if any) at the top of the saved list. */
export function archive(saved: SavedGame[], h: History, now = Date.now()): SavedGame[] {
  if (!current(h)) return saved;
  return [{ savedAt: now, history: h }, ...saved].slice(0, MAX_SAVED);
}

/**
 * Continue a game from a play link (/shared) on this device, for example at home after a lesson: the game that
 * is open now goes to the saved list (nothing is lost) and the shared game becomes the open game, with its music.
 */
export function continueShared(h: History, saved: SavedGame[], spec: GameSpec, music: MusicSettings | null, now = Date.now()): { history: History; saved: SavedGame[] } {
  const history = reset({ spec, summary: "Verder vanaf een speel-link.", assumptions: [], unsupported: [], changes: [], kind: "created" }, music);
  return { history, saved: archive(saved, h, now) };
}

/** Takes a saved game out of the list to continue it. */
export function reopen(saved: SavedGame[], i: number): { history: History; saved: SavedGame[] } | null {
  const game = saved[i];
  if (!game) return null;
  return { history: game.history, saved: saved.filter((_, k) => k !== i) };
}

export function saveSaved(list: SavedGame[]): boolean {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function loadSaved(): SavedGame[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .flatMap((g: { savedAt?: unknown; history?: History }) => {
        const history = parseHistory(g?.history);
        return current(history) ? [{ savedAt: typeof g.savedAt === "number" ? g.savedAt : 0, history }] : [];
      })
      .slice(0, MAX_SAVED);
  } catch {
    return [];
  }
}
