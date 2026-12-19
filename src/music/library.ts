"use client";

import { parseSong, type Song } from "./song";

/** Saved songs on this device only (localStorage). The name is the maker's own and never leaves the device. */
export interface SavedSong { id: string; name: string; song: Song; savedAt: string }

const KEY = "promptplay.songs.v1";
export const MAX_SONGS = 30;

export function loadSongs(): SavedSong[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((x) => {
      const song = parseSong((x as SavedSong)?.song);
      const name = typeof (x as SavedSong)?.name === "string" ? (x as SavedSong).name.slice(0, 40) : "";
      const id = typeof (x as SavedSong)?.id === "string" ? (x as SavedSong).id.slice(0, 40) : "";
      return song && id ? [{ id, name: name || "Mijn nummer", song, savedAt: String((x as SavedSong).savedAt ?? "") }] : [];
    }).slice(0, MAX_SONGS);
  } catch {
    return [];
  }
}

function store(list: SavedSong[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_SONGS))); return true; } catch { return false; }
}

export function saveSong(name: string, song: Song): SavedSong | null {
  const entry: SavedSong = { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: name.trim().slice(0, 40) || "Mijn nummer", song, savedAt: new Date().toISOString() };
  return store([entry, ...loadSongs()]) ? entry : null;
}

export function deleteSong(id: string): SavedSong[] {
  const list = loadSongs().filter((s) => s.id !== id);
  store(list);
  return list;
}
