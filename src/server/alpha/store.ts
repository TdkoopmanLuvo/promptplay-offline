import "server-only";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Persistent private-alpha storage on a single SQLite file (node:sqlite,
 * built into Node 24 — no dependency). Holds pseudonymous, aggregate data
 * (usage counters, estimated AI spend, a pause flag, aggregate outcomes,
 * structured feedback) and, for closed access, one row per access request
 * (the e-mail address, a status and when it changed) plus personal invitation
 * codes as HMACs (accounts.ts). Never prompts, game text, names or IP addresses.
 *
 * Every method throws on any storage problem; callers decide to fail closed.
 */

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS usage_daily  (day TEXT NOT NULL, tid TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (day, tid));
CREATE TABLE IF NOT EXISTS usage_window (tid TEXT NOT NULL, window_start INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (tid, window_start));
CREATE TABLE IF NOT EXISTS spend_daily  (day TEXT PRIMARY KEY, reserved_usd REAL NOT NULL DEFAULT 0, spent_usd REAL NOT NULL DEFAULT 0, ai_calls INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings     (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outcomes     (day TEXT NOT NULL, tid TEXT NOT NULL, mode TEXT NOT NULL, outcome TEXT NOT NULL, count INTEGER NOT NULL, latency_sum_ms INTEGER NOT NULL, latency_max_ms INTEGER NOT NULL, repairs INTEGER NOT NULL, PRIMARY KEY (day, tid, mode, outcome));
CREATE TABLE IF NOT EXISTS access_requests (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, status TEXT NOT NULL, created_at INTEGER NOT NULL, decided_at INTEGER, notified INTEGER NOT NULL DEFAULT 0, repeats INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS personal_invites (tid TEXT PRIMARY KEY, request_id TEXT, hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, revoked_at INTEGER, admin INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS revoked_testers (tid TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS class_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER);
CREATE TABLE IF NOT EXISTS feedback     (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, tid TEXT NOT NULL, activity TEXT NOT NULL, did_what_asked TEXT NOT NULL, ease INTEGER NOT NULL, obstacles TEXT NOT NULL, comment TEXT, app_version TEXT, last_outcome TEXT, last_latency_ms INTEGER, game_title TEXT, spec_hash TEXT);
`;

export class AlphaStore {
  readonly db: DatabaseSync;
  constructor(readonly path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    // Added 7 Dec 2026 (klasmodus): a personal invitation can belong to a class group.
    const cols = this.db.prepare("PRAGMA table_info(personal_invites)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "class_id")) this.db.exec("ALTER TABLE personal_invites ADD COLUMN class_id TEXT");
    // Added 10 Dec 2026 (jeugdmodus): a class group can be for pupils under 18, with consent arranged by the school.
    const groupCols = this.db.prepare("PRAGMA table_info(class_groups)").all() as { name: string }[];
    if (!groupCols.some((c) => c.name === "youth")) this.db.exec("ALTER TABLE class_groups ADD COLUMN youth INTEGER NOT NULL DEFAULT 0");
  }

  /** Run fn in one IMMEDIATE transaction (serialises check-and-increment). */
  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw e;
    }
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  /**
   * Retention: delete everything stored before `cutoffDay` (UTC "YYYY-MM-DD").
   * Settings (the pause flag) hold no tester data and are kept.
   */
  purgeBefore(cutoffDay: string): number {
    const cutoffMs = Date.parse(`${cutoffDay}T00:00:00Z`);
    return this.tx(() => {
      let n = 0;
      for (const table of ["usage_daily", "spend_daily", "outcomes"]) {
        n += Number(this.db.prepare(`DELETE FROM ${table} WHERE day < ?`).run(cutoffDay).changes);
      }
      n += Number(this.db.prepare("DELETE FROM feedback WHERE created_at < ?").run(cutoffDay).changes);
      n += Number(this.db.prepare("DELETE FROM usage_window WHERE window_start < ?").run(cutoffMs).changes);
      return n;
    });
  }

  /** Oldest day for which any tester data is stored, or null. */
  oldestDay(): string | null {
    const row = this.db
      .prepare(
        "SELECT MIN(d) AS d FROM (SELECT MIN(day) AS d FROM usage_daily UNION ALL SELECT MIN(day) FROM spend_daily UNION ALL SELECT MIN(day) FROM outcomes UNION ALL SELECT MIN(substr(created_at, 1, 10)) FROM feedback)",
      )
      .get() as { d: string | null };
    return row.d;
  }

  /** Write probe for the health check: fails if the file is not writable. */
  probe(): void {
    this.setSetting("last_probe", new Date().toISOString());
  }

  close(): void {
    this.db.close();
  }
}

/** UTC day key, e.g. "2026-10-10". */
export const dayKey = (nowMs: number) => new Date(nowMs).toISOString().slice(0, 10);

/** Tester data older than this is deleted automatically (see UsageLimiter and scripts/alpha-admin.mjs). */
export const RETENTION_DAYS = 30;

/** First day that is still kept: data from before this day is deleted. */
export const retentionCutoff = (nowMs: number) => dayKey(nowMs - RETENTION_DAYS * 86_400_000);

export function storePath(env: Record<string, string | undefined> = process.env): string {
  return `${env.PROMPTPLAY_DATA_DIR || `${process.cwd()}/.data`}/alpha.db`;
}

const g = globalThis as unknown as { __promptplayAlphaStore?: { path: string; store: AlphaStore } };

/** One store per process and path. Throws if the file cannot be opened (callers fail closed). */
export function alphaStore(path = storePath()): AlphaStore {
  const cached = g.__promptplayAlphaStore;
  if (cached && cached.path === path) return cached.store;
  const store = new AlphaStore(path);
  g.__promptplayAlphaStore = { path, store };
  return store;
}

/** Tests only: forget the cached store. */
export function resetAlphaStoreCache(): void {
  try {
    g.__promptplayAlphaStore?.store.close();
  } catch {
    /* ignore */
  }
  g.__promptplayAlphaStore = undefined;
}
