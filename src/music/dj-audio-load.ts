"use client";

import { detectTempo, refineFirstBeat } from "./dsp/analysis";
import { loudnessDb } from "./dsp/filters";
import { fileMeta, houseMeta, MIX_RATE, type AudioTrackMeta } from "./dj-audio";
import { HOUSE_TRACKS, masterSong } from "./dj-catalog";

/**
 * Loading audio for the AI-DJ in the browser:
 * - PromptPlay masters: fetched from /api/dj/audio (Opus/WebM or AAC/M4A, whichever this browser plays),
 *   decoded to 32 kHz mono, and their beat grid checked against the audio (a decoder may shift it a
 *   few milliseconds).
 * - The maker's own files: read and analysed on this device only (tempo, downbeat, loudness). They are
 *   never uploaded, stored or shared; closing the page forgets them.
 */

export interface Manifest { version: string; tracks: { id: string; seconds: number; m4a?: number; webm?: number }[] }

export async function fetchManifest(): Promise<Manifest | null> {
  try {
    const res = await fetch("/api/dj/audio/manifest.json", { cache: "no-cache" });
    if (!res.ok) return null;
    const m = (await res.json()) as Manifest;
    return Array.isArray(m?.tracks) ? m : null;
  } catch { return null; }
}

type Offline = typeof OfflineAudioContext;
const offlineCtor = (): Offline => window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: Offline }).webkitOfflineAudioContext;

/** Decode any audio the browser can read to 32 kHz mono. */
export async function decodeMono(bytes: ArrayBuffer): Promise<Float32Array> {
  const Ctx = offlineCtor();
  const ctx = new Ctx(1, MIX_RATE, MIX_RATE);
  const buffer: AudioBuffer = await new Promise((resolve, reject) => {
    // Older Safari only has the callback form.
    const p = ctx.decodeAudioData(bytes.slice(0), resolve, reject) as Promise<AudioBuffer> | undefined;
    p?.then(resolve, reject);
  });
  if (buffer.numberOfChannels === 1 && buffer.sampleRate === MIX_RATE) return buffer.getChannelData(0).slice();
  const n = buffer.length;
  const out = new Float32Array(n);
  for (let c = 0; c < buffer.numberOfChannels; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) out[i]! += d[i]! / buffer.numberOfChannels; }
  if (buffer.sampleRate === MIX_RATE) return out;
  // decodeAudioData already resamples to the context rate; this is only a safety net.
  const ratio = buffer.sampleRate / MIX_RATE;
  const res = new Float32Array(Math.floor(n / ratio));
  for (let i = 0; i < res.length; i++) { const p = i * ratio, k = Math.floor(p), f = p - k; res[i] = out[k]! * (1 - f) + (out[k + 1] ?? 0) * f; }
  return res;
}

/** Formats to try, best first, for this browser. */
export function formats(): ("webm" | "m4a")[] {
  const a = typeof Audio !== "undefined" ? new Audio() : null;
  const webm = a?.canPlayType('audio/webm; codecs="opus"') ?? "";
  const aac = a?.canPlayType('audio/mp4; codecs="mp4a.40.2"') ?? "";
  // Safari decodes AAC natively and reliably; Chromium and Firefox prefer Opus.
  if (aac === "probably" && !webm) return ["m4a"];
  if (/Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent)) return ["m4a", "webm"];
  return webm ? ["webm", "m4a"] : ["m4a", "webm"];
}

const compressed = new Map<string, ArrayBuffer>();
const grids = new Map<string, number>();
export const HOUSE_META = new Map(HOUSE_TRACKS.map((t) => [t.id, houseMeta(t.id, t.name, masterSong(t))]));

/** A master decoded to 32 kHz mono (the compressed file is cached in memory), with its beat grid checked against the audio. */
export async function loadMaster(id: string, version: string): Promise<{ data: Float32Array; meta: AudioTrackMeta; format: string }> {
  const meta = HOUSE_META.get(id);
  if (!meta) throw new Error(`unknown_track:${id}`);
  let last: unknown = null;
  for (const format of formats()) {
    const key = `${id}.${format}`;
    try {
      let bytes = compressed.get(key);
      if (!bytes) {
        const res = await fetch(`/api/dj/audio/${key}?v=${encodeURIComponent(version)}`);
        if (!res.ok) throw new Error(`http_${res.status}`);
        bytes = await res.arrayBuffer();
      }
      const data = await decodeMono(bytes); // throws when this browser cannot decode the format: try the next
      compressed.set(key, bytes);
      let first = grids.get(key);
      if (first === undefined) {
        first = meta.beat ? refineFirstBeat(data, MIX_RATE, meta.bpm, meta.firstBeat) : meta.firstBeat;
        grids.set(key, first);
      }
      return { data, meta: { ...meta, firstBeat: first, seconds: data.length / MIX_RATE, loudness: loudnessDb(data, MIX_RATE) }, format };
    } catch (e) { last = e; }
  }
  throw last ?? new Error("no_format");
}

export const MAX_FILE_BYTES = 60_000_000;

/** Analyse the maker's own audio file on this device. */
export async function analyseFile(id: string, file: File): Promise<{ meta: AudioTrackMeta; bytes: ArrayBuffer }> {
  if (file.size > MAX_FILE_BYTES) throw new Error("too_large");
  const bytes = await file.arrayBuffer();
  const data = await decodeMono(bytes);
  if (data.length < MIX_RATE * 8) throw new Error("too_short");
  const tempo = detectTempo(data, MIX_RATE);
  const name = file.name.replace(/\.[a-z0-9]{2,5}$/i, "").slice(0, 60) || "Eigen bestand";
  return { meta: fileMeta(id, name, data.length / MIX_RATE, tempo, loudnessDb(data, MIX_RATE)), bytes };
}
