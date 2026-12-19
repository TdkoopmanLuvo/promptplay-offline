import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { DEFAULT_QUEUE, MusicJobQueue } from "./jobs";
import { MODELS, modelClearance, usableFor, type Purpose } from "./registry";

/**
 * Server side of the music engine: configuration, the license gate and the one queue.
 *
 * PROMPTPLAY_MUSIC_ENGINE    off (default) | evaluation | commercial
 * PROMPTPLAY_MUSIC_MODEL     model id from the registry (default acestep-1.5-turbo-q8)
 * PROMPTPLAY_MUSIC_WORKER_TOKEN  shared secret of the workers, ≥ 32 characters (only in .env.local / the server env)
 *
 * AI audio only runs when the mode is set AND the model is cleared for that purpose (registry.usableFor). With
 * mode "commercial" an evaluation-only model is refused, so an unclear model can never reach a commercial feature
 * through configuration. Without a worker token the worker API answers 503.
 */
export interface EngineStatus {
  enabled: boolean;
  purpose: Purpose | null;
  model: string;
  modelLabel: string;
  clearance: string;
  /** Shown next to every AI result. */
  label: string;
  /** A worker asked for work in the last 30 s. */
  workerOnline: boolean;
  reason?: "off" | "model_not_cleared" | "no_worker_token";
}

type Env = Record<string, string | undefined>;

const g = globalThis as { __ppMusicQueue?: MusicJobQueue; __ppMusicWorkerSeen?: number };

export function engineStatus(env: Env = process.env, now = Date.now()): EngineStatus {
  const mode = (env.PROMPTPLAY_MUSIC_ENGINE ?? "off").toLowerCase();
  const model = env.PROMPTPLAY_MUSIC_MODEL || "acestep-1.5-turbo-q8";
  const entry = MODELS.find((m) => m.id === model);
  const clearance = modelClearance(model);
  const purpose: Purpose | null = mode === "evaluation" ? "evaluation" : mode === "commercial" ? "commercial" : null;
  const base = {
    purpose,
    model,
    modelLabel: entry?.label ?? model,
    clearance,
    label: clearance === "cleared" ? "AI-gegenereerd" : "AI-gegenereerd (proef, niet commercieel)",
    workerOnline: now - (g.__ppMusicWorkerSeen ?? 0) < 30_000,
  };
  if (!purpose) return { ...base, enabled: false, reason: "off" };
  if (!entry || !entry.aiGenerated || !usableFor(model, purpose)) return { ...base, enabled: false, reason: "model_not_cleared" };
  if ((env.PROMPTPLAY_MUSIC_WORKER_TOKEN ?? "").length < 32) return { ...base, enabled: false, reason: "no_worker_token" };
  return { ...base, enabled: true };
}

export function musicQueue(env: Env = process.env): MusicJobQueue {
  if (!g.__ppMusicQueue) {
    const dir = `${env.PROMPTPLAY_DATA_DIR || `${process.cwd()}/.data`}/music-jobs`;
    const int = (v: string | undefined, d: number) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : d);
    g.__ppMusicQueue = new MusicJobQueue({ ...DEFAULT_QUEUE, dir, perTesterPerDay: int(env.PROMPTPLAY_MUSIC_PER_DAY, DEFAULT_QUEUE.perTesterPerDay) });
  }
  return g.__ppMusicQueue;
}

/** Constant-time check of the worker's bearer token. */
export function workerAuthorized(request: Request, env: Env = process.env): boolean {
  const expected = env.PROMPTPLAY_MUSIC_WORKER_TOKEN ?? "";
  if (expected.length < 32) return false;
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  const ok = timingSafeEqual(a, b) && given.length === expected.length;
  if (ok) g.__ppMusicWorkerSeen = Date.now();
  return ok;
}

export const NO_STORE = { "Cache-Control": "no-store" } as const;
