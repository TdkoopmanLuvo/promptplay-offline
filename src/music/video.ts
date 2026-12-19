/**
 * "Dansvideo" (/music/video): a vertical dance video on a PromptPlay beat, recorded and kept on the
 * device. Pure helpers here; the page is src/ui/DanceVideo.tsx.
 *
 * Audio in the file is only the PromptPlay beat, the maker's own tracks from the mixer (if they choose
 * them) and, if the maker turns it on, their own microphone. Never audio from a streaming service: the
 * page has no way to load one.
 */

import { parseSong, type Song } from "./song";

export const VIDEO_LENGTHS = [15, 30, 60] as const;
export type VideoLength = (typeof VIDEO_LENGTHS)[number];
/** Recorded frame: 9:16, 720×1280 (enough for social video, light for a phone to encode). */
export const FRAME = { width: 720, height: 1280, fps: 30 } as const;
/** Bits per second for the video: enough to keep fast dance moves sharp at 720×1280, 30 fps. */
export const VIDEO_BITRATE = 6_000_000;
export const SYNC_LIMITS = { min: -200, max: 400, step: 10 } as const;

/** The beat fitted to the video length (the arrangement fits 15, 30 or 60 seconds to the tempo). */
export function beatForVideo(song: Song, seconds: VideoLength): Song {
  const next: Song = { ...song, length: String(seconds) as Song["length"] };
  delete next.parts;
  return parseSong(next) ?? song;
}

/**
 * The part of a camera frame to draw so it fills a 9:16 frame (like CSS object-fit: cover), centred.
 * Works for landscape and portrait camera frames.
 */
export function coverCrop(srcW: number, srcH: number, outW = FRAME.width, outH = FRAME.height): { sx: number; sy: number; sw: number; sh: number } {
  if (srcW <= 0 || srcH <= 0) return { sx: 0, sy: 0, sw: 0, sh: 0 };
  const target = outW / outH;
  if (srcW / srcH > target) {
    const sw = Math.round(srcH * target);
    return { sx: Math.round((srcW - sw) / 2), sy: 0, sw, sh: srcH };
  }
  const sh = Math.round(srcW / target);
  return { sx: 0, sy: Math.round((srcH - sh) / 2), sw: srcW, sh };
}

/** The best recording format this browser offers: MP4 first (iPhone, video apps), WebM as fallback. */
export const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a",
  // Chrome: H.264 video with Opus audio in MP4 (better for video apps than VP9).
  "video/mp4;codecs=avc1.42E01E,opus",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
] as const;
export function pickMime(isSupported: (t: string) => boolean): string | null {
  for (const t of MIME_CANDIDATES) { try { if (isSupported(t)) return t; } catch { /* keep looking */ } }
  return null;
}
export const extensionFor = (mime: string) => (mime.startsWith("video/mp4") ? "mp4" : "webm");

export function videoFileName(song: Pick<Song, "music">, seconds: number, mime: string, withMix = false): string {
  return `promptplay-dans-${song.music.style}-${song.music.bpm}bpm${withMix ? "-mix" : ""}-${seconds}s.${extensionFor(mime)}`;
}

/** Count on the beat for dancers: 1–8, or null before the beat starts. */
export function danceCount(elapsedSec: number, bpm: number): number | null {
  if (!(elapsedSec >= 0)) return null;
  return (Math.floor((elapsedSec * bpm) / 60) % 8) + 1;
}

/**
 * Where the music must sit in the file so it lines up with the dancing. The dancer hears the beat late
 * (speaker latency) and the camera delivers frames late (capture latency), so the music in the file is
 * delayed by about the sum. The maker can correct it on the result screen.
 */
export function defaultSyncMs(ctx: { outputLatency?: number; baseLatency?: number }, cameraMs = 80): number {
  const out = (Number.isFinite(ctx.outputLatency) ? ctx.outputLatency! : 0) + (Number.isFinite(ctx.baseLatency) ? ctx.baseLatency! : 0);
  return clampSync(out * 1000 + cameraMs);
}
export const clampSync = (ms: number) => Math.round(Math.max(SYNC_LIMITS.min, Math.min(SYNC_LIMITS.max, ms)) / SYNC_LIMITS.step) * SYNC_LIMITS.step || 0;

/**
 * When to start the beat relative to a running video of the take, for the re-render with a new sync.
 * `beatAtSec` is where the beat started in the take (video time), `syncMs` the new correction.
 */
export function beatStartFor(mediaTime: number, nowCtx: number, beatAtSec: number, syncMs: number): { when: number; offset: number } {
  const target = beatAtSec + syncMs / 1000 - mediaTime; // seconds from now
  return target >= 0 ? { when: nowCtx + target, offset: 0 } : { when: nowCtx, offset: -target };
}
