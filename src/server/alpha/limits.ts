import "server-only";
import type { TokenUsage } from "@/ai/types";
import { estimateUsd } from "./spend";
import { alphaStore, dayKey, retentionCutoff, type AlphaStore } from "./store";
import { t } from "@/i18n/lang";

/**
 * Private-alpha AI usage limits (Milestone 6B), checked BEFORE the pipeline
 * runs. The pipeline and the safety layer are not involved: a denied request
 * never reaches the AI.
 *
 * - Per tester: max concurrent, per 10-minute window, per UTC day.
 * - Global: max concurrent, per UTC day, and a daily estimated-spend budget.
 *   A request must reserve its worst-case cost first; the reservation is
 *   replaced by the estimated actual cost when it finishes.
 * - Kill switch: PROMPTPLAY_AI_ENABLED=false, or the "ai_paused" flag in the
 *   database (set by scripts/alpha-admin.mjs, no restart needed).
 * - Fail closed: any storage error denies the request and puts the limiter in
 *   a broken state that keeps denying until the process restarts.
 * - Retention: once per UTC day, before writing, data older than
 *   RETENTION_DAYS is deleted (a failed purge also fails closed).
 */

export type DenyReason =
  | "paused"
  | "unavailable"
  | "tester_concurrent"
  | "tester_window"
  | "tester_day"
  | "global_concurrent"
  | "global_day"
  | "budget";

export const DENY_MESSAGES: Record<DenyReason, string> = {
  get paused() { return t("Het PromptPlay-team heeft de AI even uitgezet. Je huidige game is veilig — probeer het later opnieuw.", "The PromptPlay team has switched the AI off for a moment. Your current game is safe — please try again later."); },
  get unavailable() { return t("De AI is tijdelijk niet beschikbaar. Je huidige game is veilig — probeer het later opnieuw.", "The AI is temporarily unavailable. Your current game is safe — please try again later."); },
  get tester_concurrent() { return t("Je vorige verzoek wordt nog gemaakt. Wacht tot dat klaar is.", "Your previous request is still being made. Please wait until it is done."); },
  get tester_window() { return t("Je hebt de afgelopen minuten veel verzoeken gestuurd. Wacht een paar minuten en probeer het opnieuw.", "You sent many requests in the last few minutes. Wait a few minutes and try again."); },
  get tester_day() { return t("Je hebt je limiet voor vandaag bereikt. Bedankt voor het testen — probeer het morgen opnieuw.", "You have reached your limit for today. Thanks for testing — please try again tomorrow."); },
  get global_concurrent() { return t("Er wordt al een andere game gemaakt. Jouw verzoek is niet gestart en staat niet in de wachtrij. Je game en tekst zijn ongewijzigd. Probeer het over een paar minuten opnieuw.", "Another game is being made already. Your request did not start and is not queued. Your game and text are unchanged. Please try again in a few minutes."); },
  get global_day() { return t("PromptPlay heeft de totale limiet voor vandaag bereikt. Probeer het morgen opnieuw.", "PromptPlay has reached its total limit for today. Please try again tomorrow."); },
  get budget() { return t("PromptPlay heeft de totale limiet voor vandaag bereikt. Probeer het morgen opnieuw.", "PromptPlay has reached its total limit for today. Please try again tomorrow."); },
};

export interface LimitConfig {
  aiEnabled: boolean;
  /** Local Ollama has no per-request service fee: keep telemetry, skip count and spend caps. */
  unmeteredLocal?: boolean;
  testerConcurrent: number;
  testerPerWindow: number;
  windowMs: number;
  testerPerDay: number;
  globalConcurrent: number;
  globalPerDay: number;
  dailyBudgetUsd: number;
  /** Worst-case cost reserved per request (see worstCaseRequestUsd). */
  reservationUsd: number;
}

const int = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : d;
};
const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

export function limitConfig(reservationUsd: number, env: Record<string, string | undefined> = process.env): LimitConfig {
  return {
    // Anything other than an explicit "true"/unset keeps the AI on; "false"/"0"/"off" pause it.
    aiEnabled: !["false", "0", "off", "no"].includes((env.PROMPTPLAY_AI_ENABLED ?? "true").toLowerCase()),
    unmeteredLocal: env.PROMPTPLAY_LOCAL_AI_ONLY === "true" || env.PROMPTPLAY_AI_PROVIDER === "ollama",
    testerConcurrent: int(env.PROMPTPLAY_LIMIT_CONCURRENT_PER_TESTER, 1),
    testerPerWindow: int(env.PROMPTPLAY_LIMIT_PER_10MIN, 10),
    windowMs: 10 * 60_000,
    testerPerDay: int(env.PROMPTPLAY_LIMIT_PER_DAY, 60),
    globalConcurrent: int(env.PROMPTPLAY_LIMIT_GLOBAL_CONCURRENT, 3),
    globalPerDay: int(env.PROMPTPLAY_LIMIT_GLOBAL_PER_DAY, 200),
    dailyBudgetUsd: num(env.PROMPTPLAY_DAILY_AI_BUDGET_USD, 5),
    reservationUsd,
  };
}

export interface Lease {
  /** Charge the estimated actual cost and record the aggregate outcome; then free the slot. Idempotent. */
  finish(result: { mode: string; outcome: string; latencyMs: number; repairs: number; usage: readonly TokenUsage[] }): void;
  /** Free the slot without a result (e.g. the request crashed). Keeps the reservation charged. Idempotent. */
  release(): void;
}

export type Acquire = { ok: true; lease: Lease } | { ok: false; reason: DenyReason; message: string };

const deny = (reason: DenyReason): Acquire => ({ ok: false, reason, message: DENY_MESSAGES[reason] });

export class UsageLimiter {
  private active = new Map<string, number>();
  private activeTotal = 0;
  private broken = false;
  /** UTC day of the last retention purge (purged at most once per day). */
  private purgedDay: string | null = null;

  constructor(
    private readonly openStore: () => AlphaStore,
    private readonly config: () => LimitConfig,
    private readonly now: () => number = Date.now,
  ) {}

  get isBroken(): boolean {
    return this.broken;
  }

  acquire(tid: string): Acquire {
    let cfg: LimitConfig;
    let store: AlphaStore;
    try {
      cfg = this.config();
      store = this.openStore();
    } catch {
      this.broken = true;
      return deny("unavailable");
    }
    if (!cfg.aiEnabled) return deny("paused");
    if (this.broken) return deny("unavailable");
    if ((this.active.get(tid) ?? 0) >= cfg.testerConcurrent) return deny("tester_concurrent");
    if (this.activeTotal >= cfg.globalConcurrent) return deny("global_concurrent");

    const nowMs = this.now();
    const day = dayKey(nowMs);
    const windowStart = Math.floor(nowMs / cfg.windowMs) * cfg.windowMs;
    let verdict: DenyReason | null;
    try {
      // Retention: data older than RETENTION_DAYS is deleted before new data is written.
      // If that fails, the retention promise cannot be kept, so this fails closed like any storage error.
      if (this.purgedDay !== day) {
        store.purgeBefore(retentionCutoff(nowMs));
        this.purgedDay = day;
      }
      verdict = store.tx(() => {
        if (store.getSetting("ai_paused") === "1") return "paused" as const;
        const db = store.db;
        const tDay = (db.prepare("SELECT count FROM usage_daily WHERE day = ? AND tid = ?").get(day, tid) as { count: number } | undefined)?.count ?? 0;
        const gDay = (db.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM usage_daily WHERE day = ?").get(day) as { n: number }).n;
        const tWin = (db.prepare("SELECT count FROM usage_window WHERE tid = ? AND window_start = ?").get(tid, windowStart) as { count: number } | undefined)?.count ?? 0;
        const spend = (db.prepare("SELECT reserved_usd + spent_usd AS usd FROM spend_daily WHERE day = ?").get(day) as { usd: number } | undefined)?.usd ?? 0;
        if (!cfg.unmeteredLocal && tWin >= cfg.testerPerWindow) return "tester_window" as const;
        if (!cfg.unmeteredLocal && tDay >= cfg.testerPerDay) return "tester_day" as const;
        if (!cfg.unmeteredLocal && gDay >= cfg.globalPerDay) return "global_day" as const;
        if (!cfg.unmeteredLocal && spend + cfg.reservationUsd > cfg.dailyBudgetUsd) return "budget" as const;
        db.prepare("INSERT INTO usage_daily (day, tid, count) VALUES (?, ?, 1) ON CONFLICT(day, tid) DO UPDATE SET count = count + 1").run(day, tid);
        db.prepare("INSERT INTO usage_window (tid, window_start, count) VALUES (?, ?, 1) ON CONFLICT(tid, window_start) DO UPDATE SET count = count + 1").run(tid, windowStart);
        db.prepare("DELETE FROM usage_window WHERE window_start < ?").run(windowStart - cfg.windowMs);
        db.prepare("INSERT INTO spend_daily (day, reserved_usd) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET reserved_usd = reserved_usd + excluded.reserved_usd").run(day, cfg.reservationUsd);
        return null;
      });
    } catch {
      this.broken = true;
      return deny("unavailable");
    }
    if (verdict) return deny(verdict);

    this.active.set(tid, (this.active.get(tid) ?? 0) + 1);
    this.activeTotal += 1;
    let done = false;
    const free = () => {
      if (done) return;
      done = true;
      const n = (this.active.get(tid) ?? 1) - 1;
      if (n <= 0) this.active.delete(tid);
      else this.active.set(tid, n);
      this.activeTotal -= 1;
    };
    return {
      ok: true,
      lease: {
        finish: (r) => {
          if (done) return;
          try {
            const usd = estimateUsd(r.usage);
            store.tx(() => {
              store.db
                .prepare("UPDATE spend_daily SET reserved_usd = MAX(0, reserved_usd - ?), spent_usd = spent_usd + ?, ai_calls = ai_calls + ? WHERE day = ?")
                .run(cfg.reservationUsd, usd, r.usage.length, day);
              store.db
                .prepare(
                  "INSERT INTO outcomes (day, tid, mode, outcome, count, latency_sum_ms, latency_max_ms, repairs) VALUES (?, ?, ?, ?, 1, ?, ?, ?) " +
                    "ON CONFLICT(day, tid, mode, outcome) DO UPDATE SET count = count + 1, latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms, latency_max_ms = MAX(latency_max_ms, excluded.latency_max_ms), repairs = repairs + excluded.repairs",
                )
                .run(day, tid, r.mode, r.outcome, Math.round(r.latencyMs), Math.round(r.latencyMs), r.repairs);
            });
          } catch {
            // The spend could not be recorded, so the budget can no longer be enforced: fail closed.
            this.broken = true;
          } finally {
            free();
          }
        },
        release: free,
      },
    };
  }
}

const g = globalThis as unknown as { __promptplayLimiter?: UsageLimiter };

/** The process-wide limiter (one instance, as the alpha runs on a single machine). */
export function usageLimiter(reservationUsd: () => number): UsageLimiter {
  return (g.__promptplayLimiter ??= new UsageLimiter(() => alphaStore(), () => limitConfig(reservationUsd())));
}
