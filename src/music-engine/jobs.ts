import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AudioJobInput, MusicFeedback, WorkerReport } from "./contract";

/**
 * The job queue between PromptPlay and the music workers.
 *
 * - The web server never runs a model. It keeps jobs; a worker (any machine, any hardware) asks for the next
 *   job over HTTPS, makes the audio and sends it back. Workers only connect OUT, so the worker host needs no
 *   open port and can sit at home, in an office or at any host.
 * - Jobs are kept in memory and in a small SQLite file (`queue.sqlite`, node:sqlite, no dependency), so a
 *   server restart keeps waiting and finished jobs. Finished audio is a file next to it, deleted after `ttlMs`.
 * - Nothing about the player is in a job except an opaque tester id (for limits and ownership).
 * - Limits: per tester per day, waiting jobs in total, one running job per worker lease.
 */
export type JobState = "waiting" | "running" | "done" | "failed";

/** One stored rating: the player's choice plus what the worker measured. Nothing about the player. */
export interface FeedbackRow {
  rating: number;
  heard?: { calm: number; normal: number; intense: number };
  accents?: { fill: number; ending: number };
  style: string;
  bpm: number;
  bars: number;
  method: string;
  layersOk: { calm: boolean; intense: boolean };
  accentsMade: { fill: boolean; ending: boolean };
  makeSeconds: number;
  device: string;
  /** "job": made for this player; "library": a ready-made pack. */
  source?: "job" | "library";
}

export interface Job {
  id: string;
  tid: string;
  input: AudioJobInput;
  /** Id of the source audio job for a repaint. */
  sourceId?: string;
  state: JobState;
  created: number;
  started?: number;
  finished?: number;
  leaseUntil?: number;
  attempts: number;
  /** Order of arrival (several jobs can share a millisecond). */
  seq: number;
  error?: string;
  report?: WorkerReport;
  bytes?: number;
}

export interface QueueConfig {
  dir: string;
  perTesterPerDay: number;
  maxWaiting: number;
  /** A worker that does not report back within this time loses the job; it goes back in the queue once. */
  leaseMs: number;
  /** Finished audio is kept this long. */
  ttlMs: number;
  maxAudioBytes: number;
}

export const DEFAULT_QUEUE: Omit<QueueConfig, "dir"> = {
  perTesterPerDay: 6,
  maxWaiting: 4,
  // A CPU-only worker needs about 6 minutes for 120 s of audio (measured on an M4 CPU).
  leaseMs: 10 * 60_000,
  ttlMs: 2 * 60 * 60_000,
  // 120 s stereo 48 kHz 16-bit WAV = 23 MB; keep a margin.
  maxAudioBytes: 25 * 1024 * 1024,
};

export type CreateResult = { ok: true; job: Job } | { ok: false; reason: "tester_day" | "queue_full" | "source_missing" };

const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

export class MusicJobQueue {
  private jobs = new Map<string, Job>();
  private perDay = new Map<string, number>();
  private day = "";
  private seq = 0;
  private parts = new Map<string, Buffer[]>();

  private db: DatabaseSync;

  constructor(private cfg: QueueConfig, private now: () => number = Date.now) {
    mkdirSync(cfg.dir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(cfg.dir, "queue.sqlite"));
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;");
    this.db.exec("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS per_day (day TEXT NOT NULL, tid TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (day, tid));");
    // Anonymous ratings, kept after the job is gone: no tester id, no job id (only its hash, against doubles).
    this.db.exec("CREATE TABLE IF NOT EXISTS feedback (job_hash TEXT PRIMARY KEY, day TEXT NOT NULL, data TEXT NOT NULL);");
    this.load();
    this.sweepFiles();
  }

  /** Jobs and today's counts from the SQLite file (after a restart). */
  private load(): void {
    for (const row of this.db.prepare("SELECT data FROM jobs").all() as { data: string }[]) {
      try {
        const job = JSON.parse(row.data) as Job;
        this.jobs.set(job.id, job);
        this.seq = Math.max(this.seq, job.seq);
      } catch { /* a damaged row is skipped */ }
    }
    this.day = dayOf(this.now());
    for (const row of this.db.prepare("SELECT tid, count FROM per_day WHERE day = ?").all(this.day) as { tid: string; count: number }[]) this.perDay.set(row.tid, row.count);
    this.db.prepare("DELETE FROM per_day WHERE day <> ?").run(this.day);
  }

  private save(job: Job): void {
    this.db.prepare("INSERT OR REPLACE INTO jobs (id, data) VALUES (?, ?)").run(job.id, JSON.stringify(job));
  }

  private drop(id: string): void {
    this.jobs.delete(id);
    this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
  }

  close(): void { this.db.close(); }

  private file(id: string) {
    if (!/^[a-f0-9]{24}$/u.test(id)) throw new Error("bad id");
    return join(this.cfg.dir, `${id}.wav`);
  }

  /** Drop expired jobs and audio, requeue jobs whose worker went silent. */
  tick(): void {
    const now = this.now();
    if (dayOf(now) !== this.day) { this.day = dayOf(now); this.perDay.clear(); this.db.prepare("DELETE FROM per_day WHERE day <> ?").run(this.day); }
    for (const job of this.jobs.values()) {
      if (job.state === "running" && (job.leaseUntil ?? 0) < now) {
        if (job.attempts < 2) { job.state = "waiting"; job.leaseUntil = undefined; }
        else { job.state = "failed"; job.error = "worker_timeout"; job.finished = now; }
        this.save(job);
      }
      const end = job.finished ?? job.created;
      if (now - end > this.cfg.ttlMs) {
        this.drop(job.id);
        rmSync(this.file(job.id), { force: true });
      }
    }
  }

  /** Remove audio files that no job points to any more (after a restart). */
  private sweepFiles(): void {
    const now = this.now();
    for (const name of readdirSync(this.cfg.dir)) {
      const m = /^([a-f0-9]{24})\.wav$/u.exec(name);
      if (!m) continue;
      const path = join(this.cfg.dir, name);
      if (!this.jobs.has(m[1]!) || now - statSync(path).mtimeMs > this.cfg.ttlMs) rmSync(path, { force: true });
    }
  }

  create(tid: string, input: AudioJobInput, sourceId?: string): CreateResult {
    this.tick();
    if (input.kind === "repaint") {
      const src = sourceId ? this.jobs.get(sourceId) : undefined;
      if (!src || src.tid !== tid || src.state !== "done" || !existsSync(this.file(src.id))) return { ok: false, reason: "source_missing" };
    }
    if ((this.perDay.get(tid) ?? 0) >= this.cfg.perTesterPerDay) return { ok: false, reason: "tester_day" };
    const waiting = [...this.jobs.values()].filter((j) => j.state === "waiting").length;
    if (waiting >= this.cfg.maxWaiting) return { ok: false, reason: "queue_full" };
    const job: Job = { id: randomBytes(12).toString("hex"), tid, input, ...(sourceId ? { sourceId } : {}), state: "waiting", created: this.now(), attempts: 0, seq: ++this.seq };
    this.jobs.set(job.id, job);
    this.save(job);
    this.perDay.set(tid, (this.perDay.get(tid) ?? 0) + 1);
    this.db.prepare("INSERT OR REPLACE INTO per_day (day, tid, count) VALUES (?, ?, ?)").run(this.day, tid, this.perDay.get(tid)!);
    return { ok: true, job };
  }

  /** A job for its owner only; another tester gets null, exactly like a missing job. */
  get(id: string, tid: string): Job | null {
    this.tick();
    const job = this.jobs.get(id);
    return job && job.tid === tid ? job : null;
  }

  /** How many jobs wait before this one. */
  position(id: string): number {
    const job = this.jobs.get(id);
    if (!job || job.state !== "waiting") return 0;
    return [...this.jobs.values()].filter((j) => j.state === "waiting" && j.seq < job.seq).length;
  }

  audio(id: string, tid: string): Buffer | null {
    const job = this.get(id, tid);
    if (!job || job.state !== "done") return null;
    try { return readFileSync(this.file(id)); } catch { return null; }
  }

  /**
   * Audio of a finished job without the owner check, for a room that the owner shared it with. Callers must
   * have checked room membership (rooms.roomMusicPackJob) first.
   */
  sharedAudio(id: string): Buffer | null {
    this.tick();
    const job = this.jobs.get(id);
    if (!job || job.state !== "done" || job.input.kind !== "adaptive") return null;
    try { return readFileSync(this.file(id)); } catch { return null; }
  }

  /** Oldest waiting job for a worker, leased for leaseMs. Repaints get their source audio. */
  lease(): { job: Job; source?: Buffer } | null {
    this.tick();
    const next = [...this.jobs.values()].filter((j) => j.state === "waiting").sort((a, b) => a.seq - b.seq)[0];
    if (!next) return null;
    let source: Buffer | undefined;
    if (next.sourceId) {
      try { source = readFileSync(this.file(next.sourceId)); } catch {
        next.state = "failed"; next.error = "source_missing"; next.finished = this.now();
        this.save(next);
        return this.lease();
      }
    }
    next.state = "running";
    next.started = this.now();
    next.leaseUntil = this.now() + this.cfg.leaseMs;
    next.attempts += 1;
    this.save(next);
    return { job: next, ...(source ? { source } : {}) };
  }

  /** Source audio of a running repaint job, for the worker that leased it. */
  leasedSource(id: string): Buffer | null {
    const job = this.jobs.get(id);
    if (!job || job.state !== "running" || !job.sourceId) return null;
    try { return readFileSync(this.file(job.sourceId)); } catch { return null; }
  }

  /**
   * One part of a result upload. Request bodies through the Next.js proxy are capped at 10 MB, so the worker
   * sends the WAV in parts (in order, each ≤ 8 MB); the last part completes the job.
   */
  addPart(id: string, index: number, total: number, part: Buffer, report: WorkerReport): "ok" | "more" | "unknown" | "bad_audio" {
    const job = this.jobs.get(id);
    if (!job || job.state !== "running") return "unknown";
    const parts = (this.parts.get(id) ?? []);
    const size = parts.reduce((n, b) => n + b.byteLength, 0) + part.byteLength;
    if (index !== parts.length || total < 1 || total > 4 || index >= total || part.byteLength > 8 * 1024 * 1024 || size > this.cfg.maxAudioBytes) {
      this.parts.delete(id);
      this.fail(id, "bad_upload");
      return "bad_audio";
    }
    parts.push(part);
    this.parts.set(id, parts);
    if (parts.length < total) return "more";
    this.parts.delete(id);
    return this.complete(id, Buffer.concat(parts), report);
  }

  /** The worker's result. Only a running job accepts one; the WAV is checked before it is kept. */
  complete(id: string, wav: Buffer, report: WorkerReport): "ok" | "unknown" | "bad_audio" {
    const job = this.jobs.get(id);
    if (!job || job.state !== "running") return "unknown";
    if (wav.byteLength > this.cfg.maxAudioBytes || !isPcmWav(wav)) {
      job.state = "failed"; job.error = "bad_audio"; job.finished = this.now();
      this.save(job);
      return "bad_audio";
    }
    writeFileSync(this.file(id), wav, { mode: 0o600 });
    job.state = "done"; job.finished = this.now(); job.report = report; job.bytes = wav.byteLength; job.leaseUntil = undefined;
    this.save(job);
    return "ok";
  }

  fail(id: string, error: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.state !== "running") return false;
    job.state = "failed"; job.error = error.slice(0, 40); job.finished = this.now(); job.leaseUntil = undefined;
    this.save(job);
    return true;
  }

  /**
   * A player's rating of their own finished adaptive soundtrack, sent with consent. Stored without the tester
   * id or the job id, together with facts about the pack that the worker measured (method, checks, timings),
   * so ratings can be compared with the measurements. One rating per job.
   */
  feedback(id: string, tid: string, fb: MusicFeedback): "ok" | "not_found" | "already" {
    const job = this.get(id, tid);
    if (!job || job.state !== "done" || job.input.kind !== "adaptive" || !job.report?.pack) return "not_found";
    const hash = createHash("sha256").update(`pp-feedback:${id}`).digest("hex").slice(0, 32);
    if (this.db.prepare("SELECT 1 FROM feedback WHERE job_hash = ?").get(hash)) return "already";
    const p = job.report.pack;
    const spec = job.input.spec;
    const row: FeedbackRow = {
      rating: fb.rating,
      ...(fb.heard ? { heard: fb.heard } : {}),
      ...(fb.accents ? { accents: fb.accents } : {}),
      style: spec.style,
      bpm: p.bpm,
      bars: p.bars,
      method: p.method ?? "rearrange",
      layersOk: { calm: p.checks.calm?.ok !== false, intense: p.checks.intense?.ok !== false },
      accentsMade: { fill: Boolean(p.accents?.fill), ending: Boolean(p.accents?.ending) },
      makeSeconds: Math.round(job.report.timings.total ?? job.report.seconds),
      device: job.report.device.slice(0, 20),
      source: "job",
    };
    this.db.prepare("INSERT INTO feedback (job_hash, day, data) VALUES (?, ?, ?)").run(hash, dayOf(this.now()), JSON.stringify(row));
    return "ok";
  }

  private libraryRated = new Set<string>();

  /**
   * A rating of a ready-made library pack. Nothing about the player is stored; doubles are refused with an
   * in-memory key only (gone after a restart), so no tester id or hash of it reaches the database.
   */
  libraryFeedback(tid: string, entry: { id: string; style: string; pack: NonNullable<WorkerReport["pack"]>; seconds?: number; device?: string }, fb: MusicFeedback): "ok" | "already" {
    const key = `${tid}\u0000${entry.id}\u0000${dayOf(this.now())}`;
    if (this.libraryRated.has(key)) return "already";
    this.libraryRated.add(key);
    const p = entry.pack;
    const row: FeedbackRow = {
      rating: fb.rating,
      ...(fb.heard ? { heard: fb.heard } : {}),
      ...(fb.accents ? { accents: fb.accents } : {}),
      style: entry.style,
      bpm: p.bpm,
      bars: p.bars,
      method: p.method ?? "rearrange",
      layersOk: { calm: p.checks.calm?.ok !== false, intense: p.checks.intense?.ok !== false },
      accentsMade: { fill: Boolean(p.accents?.fill), ending: Boolean(p.accents?.ending) },
      makeSeconds: Math.round(entry.seconds ?? 0),
      device: (entry.device ?? "library").slice(0, 20),
      source: "library",
    };
    this.db.prepare("INSERT INTO feedback (job_hash, day, data) VALUES (?, ?, ?)").run(randomBytes(16).toString("hex"), dayOf(this.now()), JSON.stringify(row));
    return "ok";
  }

  /** Totals of the anonymous ratings (for the team's own measurements; no single rating leaves this). */
  feedbackSummary(): { count: number; byMethod: Record<string, { count: number; avgRating: number }>; withAccents: { count: number; avgRating: number } } {
    const rows = (this.db.prepare("SELECT data FROM feedback").all() as { data: string }[]).flatMap((r) => { try { return [JSON.parse(r.data) as FeedbackRow]; } catch { return []; } });
    const avg = (xs: FeedbackRow[]) => (xs.length ? Math.round((xs.reduce((n, r) => n + r.rating, 0) / xs.length) * 100) / 100 : 0);
    const byMethod: Record<string, { count: number; avgRating: number }> = {};
    for (const m of new Set(rows.map((r) => r.method))) { const xs = rows.filter((r) => r.method === m); byMethod[m] = { count: xs.length, avgRating: avg(xs) }; }
    const acc = rows.filter((r) => r.accentsMade.fill || r.accentsMade.ending);
    return { count: rows.length, byMethod, withAccents: { count: acc.length, avgRating: avg(acc) } };
  }

  stats(): Record<JobState, number> {
    const s: Record<JobState, number> = { waiting: 0, running: 0, done: 0, failed: 0 };
    for (const j of this.jobs.values()) s[j.state] += 1;
    return s;
  }
}

/** A plain RIFF/WAVE file with 16-bit PCM, 1–2 channels, 22.05–48 kHz. Anything else is refused. */
export function isPcmWav(b: Buffer): boolean {
  if (b.byteLength < 44 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") return false;
  let off = 12;
  let fmtOk = false;
  while (off + 8 <= b.byteLength) {
    const id = b.toString("ascii", off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === "fmt ") {
      if (off + 24 > b.byteLength) return false;
      const format = b.readUInt16LE(off + 8);
      const channels = b.readUInt16LE(off + 10);
      const rate = b.readUInt32LE(off + 12);
      const bits = b.readUInt16LE(off + 22);
      if (!((format === 1 || format === 0xfffe) && channels >= 1 && channels <= 2 && rate >= 22_050 && rate <= 48_000 && bits === 16)) return false;
      fmtOk = true;
    }
    // The audio data must be complete: a cut-off upload has a header that promises more than it holds.
    if (id === "data") return fmtOk && size > 0 && off + 8 + size <= b.byteLength;
    off += 8 + size + (size % 2);
  }
  return false;
}
