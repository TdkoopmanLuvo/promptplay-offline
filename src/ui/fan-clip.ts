/**
 * "Maak een clip" (/fan/<id>/clip): a short vertical video of a published fan game, for the maker to post on
 * TikTok, Reels or Shorts. Computer players play the game on the maker's own song; the video is recorded in
 * the browser and stays on the device until the maker saves or shares it. Pure helpers here; the page is
 * src/ui/FanClip.tsx.
 */

import { t } from "@/i18n/lang";
import type { MakerRole } from "./fan-links";

/** 15 seconds: the length short-video apps favour, and short enough to record while you wait. */
export const FAN_CLIP_SECONDS = 15;
/** The hook is shown big over the first seconds; the last seconds are the end card with the link. */
export const INTRO_SECONDS = 2.5;
export const END_SECONDS = 3;
/** 9:16, 720×1280, 30 fps: enough for social video, light for a phone to encode. */
export const FAN_CLIP_FRAME = { width: 720, height: 1280, fps: 30 } as const;
export const FAN_CLIP_BITRATE = 5_000_000;

export const CLIP_HOOKS = ["challenge", "release", "play"] as const;
export type ClipHook = (typeof CLIP_HOOKS)[number];

export interface ClipGame { artist: string; songTitle?: string; artistScore?: number; role?: MakerRole }

/** The line at the top of the video, in the maker's voice. */
export function hookText(hook: ClipHook, g: ClipGame): string {
  if (hook === "challenge") {
    return g.artistScore && g.artistScore > 0
      ? t(`Versla mijn score: ${g.artistScore} punten`, `Beat my score: ${g.artistScore} points`)
      : t("Versla mijn score", "Beat my score");
  }
  if (hook === "release") {
    if (g.role === "dance") return t("Mijn dans is nu een game", "My dance is now a game");
    if (g.role === "photo") return t("Mijn foto is nu een game", "My photo is now a game");
    const title = g.songTitle?.trim();
    return title ? t(`Mijn nummer ‘${title}’ is nu een game`, `My song ‘${title}’ is now a game`) : t("Mijn nummer is nu een game", "My song is now a game");
  }
  return t("Niet luisteren. Spelen.", "Don't just listen. Play.");
}

/** The label for each hook choice. */
export function hookLabel(hook: ClipHook): string {
  if (hook === "challenge") return t("Uitdaging", "Challenge");
  if (hook === "release") return t("Nieuw", "New");
  return t("Speel mee", "Play along");
}

/** Which part of the clip a moment is in. */
export function clipPhase(sec: number, total = FAN_CLIP_SECONDS): "intro" | "game" | "end" {
  if (sec < INTRO_SECONDS) return "intro";
  if (sec >= total - END_SECONDS) return "end";
  return "game";
}

/** The game's link as people can type it from the video (no https://). */
export function clipLink(host: string, id: string): string {
  return `${host.replace(/^https?:\/\//, "").replace(/\/+$/, "")}/fan/${id}`;
}

/** e.g. promptplay-jayanna-linsey-clip.mp4 */
export function fanClipFileName(artist: string, ext: string): string {
  const slug = artist.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `promptplay-${slug || "game"}-clip.${ext}`;
}

/** Words onto lines no wider than maxWidth (as measured); a single word wider than that gets its own line. */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > maxWidth) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** The size of one tile so the arena fits a box, never larger than maxTile. */
export function fitTile(arenaW: number, arenaH: number, boxW: number, boxH: number, maxTile = 64): number {
  if (arenaW <= 0 || arenaH <= 0) return 1;
  return Math.max(1, Math.min(maxTile, Math.floor(Math.min(boxW / arenaW, boxH / arenaH))));
}
