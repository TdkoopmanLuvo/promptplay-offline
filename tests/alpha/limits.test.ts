import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alphaConfig } from "@/server/alpha/config";
import { DENY_MESSAGES, limitConfig, UsageLimiter, type LimitConfig } from "@/server/alpha/limits";
import { SESSION_COOKIE, signSession } from "@/server/alpha/session";
import { estimateUsd, worstCaseRequestUsd } from "@/server/alpha/spend";
import { AlphaStore, resetAlphaStoreCache } from "@/server/alpha/store";
import { alphaEnv } from "./helpers";

const T0 = Date.UTC(2026, 9, 10, 12, 0, 0);
const freshPath = () => join(mkdtempSync(join(tmpdir(), "pp-limits-")), "alpha.db");
const base: LimitConfig = { aiEnabled: true, testerConcurrent: 1, testerPerWindow: 10, windowMs: 600_000, testerPerDay: 60, globalConcurrent: 3, globalPerDay: 200, dailyBudgetUsd: 5, reservationUsd: 0.5 };
const done = { mode: "create", outcome: "success", latencyMs: 1000, repairs: 0, usage: [] };

function limiter(over: Partial<LimitConfig> = {}, path = freshPath(), clock = { t: T0 }) {
  const store = new AlphaStore(path);
  return { l: new UsageLimiter(() => store, () => ({ ...base, ...over }), () => clock.t), store, path, clock };
}

describe("per-tester limits", () => {
  it("one request at a time per tester; the slot frees when the request finishes", () => {
    const { l } = limiter();
    const a = l.acquire("t1");
    expect(a.ok).toBe(true);
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "tester_concurrent" });
    expect(l.acquire("t2").ok).toBe(true); // another tester is not blocked
    if (a.ok) a.lease.finish(done);
    expect(l.acquire("t1").ok).toBe(true);
  });

  it("the 11th request in a 10-minute window is refused, and allowed again in the next window", () => {
    const { l, clock } = limiter({ testerConcurrent: 99, globalConcurrent: 99, dailyBudgetUsd: 999 });
    for (let i = 0; i < 10; i++) expect(l.acquire("t1").ok).toBe(true);
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "tester_window", message: DENY_MESSAGES.tester_window });
    clock.t += 600_000;
    expect(l.acquire("t1").ok).toBe(true);
  });

  it("the 61st request in a UTC day is refused, and allowed again the next day", () => {
    const { l, clock } = limiter({ testerConcurrent: 999, globalConcurrent: 999, testerPerWindow: 999, dailyBudgetUsd: 999 });
    for (let i = 0; i < 60; i++) expect(l.acquire("t1").ok).toBe(true);
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "tester_day" });
    clock.t += 24 * 3600_000;
    expect(l.acquire("t1").ok).toBe(true);
  });
});

describe("unmetered local model", () => {
  it("ignores count and budget caps while keeping one active job at a time", () => {
    const cfg = limitConfig(0, {
      PROMPTPLAY_AI_PROVIDER: "ollama",
      PROMPTPLAY_LIMIT_PER_10MIN: "2",
      PROMPTPLAY_LIMIT_PER_DAY: "4",
      PROMPTPLAY_LIMIT_GLOBAL_PER_DAY: "20",
    });
    expect(cfg.unmeteredLocal).toBe(true);
    const { l } = limiter({ ...cfg, testerConcurrent: 1, globalConcurrent: 1, dailyBudgetUsd: 0 });
    for (let i = 0; i < 25; i++) {
      const lease = l.acquire("same-person");
      expect(lease.ok).toBe(true);
      expect(l.acquire("another-person")).toMatchObject({ ok: false, reason: "global_concurrent" });
      if (lease.ok) lease.lease.finish(done);
    }
  });
});

describe("global limits", () => {
  it("at most 3 requests at once across all testers", () => {
    const { l } = limiter();
    expect(["t1", "t2", "t3"].map((t) => l.acquire(t).ok)).toEqual([true, true, true]);
    expect(l.acquire("t4")).toMatchObject({ ok: false, reason: "global_concurrent" });
  });

  it("the global daily cap applies across testers", () => {
    const { l } = limiter({ testerConcurrent: 999, globalConcurrent: 999, testerPerWindow: 999, globalPerDay: 5, dailyBudgetUsd: 999 });
    for (let i = 0; i < 5; i++) expect(l.acquire(`t${i}`).ok).toBe(true);
    expect(l.acquire("t9")).toMatchObject({ ok: false, reason: "global_day" });
  });

  it("budget: a request must reserve its worst-case cost first; the reservation becomes the actual cost when it finishes", () => {
    const { l, store } = limiter({ testerConcurrent: 99, globalConcurrent: 99, testerPerWindow: 99, dailyBudgetUsd: 1.2, reservationUsd: 0.5 });
    const a = l.acquire("t1");
    const b = l.acquire("t1");
    expect([a.ok, b.ok]).toEqual([true, true]);
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "budget" }); // 0.5 + 0.5 + 0.5 > 1.2
    const usage = [{ model: "gemini-3.5-flash", inputTokens: 5000, outputTokens: 800, thinkingTokens: 700, cacheReadTokens: 0, cacheWriteTokens: 0 }];
    if (a.ok) a.lease.finish({ ...done, usage });
    const row = store.db.prepare("SELECT reserved_usd, spent_usd, ai_calls FROM spend_daily").get() as { reserved_usd: number; spent_usd: number; ai_calls: number };
    expect(row.reserved_usd).toBeCloseTo(0.5, 10);
    expect(row.spent_usd).toBeCloseTo(estimateUsd(usage), 10);
    expect(row.ai_calls).toBe(1);
    expect(l.acquire("t1").ok).toBe(true); // the freed reservation makes room again
  });

  it("the default reservation covers the full repair budget at the most expensive configured model", () => {
    const usd = worstCaseRequestUsd({ generationModels: ["gemini-3.8-flash", "gemini-3.5-flash"], classifierModels: ["gemini-3.5-flash-lite"], maxRepairs: 2, maxOutputTokens: 16000 });
    expect(usd).toBeGreaterThan(3 * (16000 * 9) / 1e6); // 3 attempts × 16k output at $9/M
    expect(worstCaseRequestUsd({ generationModels: ["unknown-model"], classifierModels: [], maxRepairs: 0, maxOutputTokens: 1000 })).toBeGreaterThan(0); // unknown ⇒ max price, never 0
  });
});

describe("emergency kill switch", () => {
  it("PROMPTPLAY_AI_ENABLED=false refuses every request", () => {
    for (const v of ["false", "0", "off", "FALSE"]) expect(limitConfig(0.5, { PROMPTPLAY_AI_ENABLED: v }).aiEnabled).toBe(false);
    expect(limitConfig(0.5, {}).aiEnabled).toBe(true);
    expect(limiter({ aiEnabled: false }).l.acquire("t1")).toMatchObject({ ok: false, reason: "paused" });
  });

  it("the database pause flag refuses every request without a restart, and can be lifted", () => {
    const { l, store } = limiter();
    store.setSetting("ai_paused", "1");
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "paused" });
    store.setSetting("ai_paused", "0");
    expect(l.acquire("t1").ok).toBe(true);
  });
});

describe("persistence", () => {
  it("counters survive a restart (new limiter on the same file)", () => {
    const path = freshPath();
    const first = limiter({ testerConcurrent: 99, globalConcurrent: 99, testerPerWindow: 99, testerPerDay: 3 }, path);
    for (let i = 0; i < 3; i++) expect(first.l.acquire("t1").ok).toBe(true);
    first.store.close();
    const second = limiter({ testerConcurrent: 99, globalConcurrent: 99, testerPerWindow: 99, testerPerDay: 3 }, path);
    expect(second.l.acquire("t1")).toMatchObject({ ok: false, reason: "tester_day" });
  });

  it("stores nothing but pseudonymous counters (no prompt or text columns)", () => {
    const { store } = limiter();
    const cols = (t: string) => (store.db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
    for (const t of ["usage_daily", "usage_window", "spend_daily", "outcomes"]) expect(cols(t).join(",")).not.toMatch(/prompt|text|request|ip|email|name/);
  });
});

describe("fail closed when storage fails", () => {
  it("a store that cannot be opened denies", () => {
    const l = new UsageLimiter(
      () => {
        throw new Error("disk gone");
      },
      () => base,
    );
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "unavailable" });
    expect(l.isBroken).toBe(true);
  });

  it("an error inside the check denies and keeps denying until restart", () => {
    const { l, store } = limiter();
    store.close(); // every query now throws
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "unavailable" });
    expect(l.acquire("t2")).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("a read-only database denies (cannot record usage)", () => {
    const path = freshPath();
    new AlphaStore(path).close();
    chmodSync(path, 0o444);
    let opened: AlphaStore | null = null;
    const l = new UsageLimiter(() => (opened ??= new AlphaStore(path)), () => base);
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "unavailable" });
    chmodSync(path, 0o644);
  });

  it("if the spend cannot be recorded after a request, the limiter fails closed", () => {
    const { l, store } = limiter();
    const a = l.acquire("t1");
    store.close();
    if (a.ok) a.lease.finish(done);
    expect(l.isBroken).toBe(true);
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("a corrupt database file denies", () => {
    const path = freshPath();
    writeFileSync(path, "this is not a sqlite database".repeat(100));
    const l = new UsageLimiter(() => new AlphaStore(path), () => base);
    expect(l.acquire("t1")).toMatchObject({ ok: false, reason: "unavailable" });
  });
});

describe("POST /api/game with limits (route level)", () => {
  let game: typeof import("../../app/api/game/route");
  const cookie = () => `${SESSION_COOKIE}=${signSession("t1", Math.floor(Date.now() / 1000), alphaConfig())}`;
  const call = (c = cookie()) => game.POST(new Request("http://localhost/api/game", { method: "POST", body: JSON.stringify({ action: "create", prompt: "A lava game" }), headers: { cookie: c } }));
  const lines = async (r: Response) => (await r.text()).trim().split("\n").map((l) => JSON.parse(l));

  beforeEach(async () => {
    vi.unstubAllEnvs();
    const dir = mkdtempSync(join(tmpdir(), "pp-route-"));
    for (const [k, v] of Object.entries({ ...alphaEnv({ PROMPTPLAY_DATA_DIR: dir }), GEMINI_API_KEY: "" })) vi.stubEnv(k, v as string);
    resetAlphaStoreCache();
    (globalThis as { __promptplayLimiter?: unknown }).__promptplayLimiter = undefined;
    game = await import("../../app/api/game/route");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAlphaStoreCache();
    (globalThis as { __promptplayLimiter?: unknown }).__promptplayLimiter = undefined;
  });

  it("kill switch: the pipeline is never reached (no progress events, no AI)", async () => {
    vi.stubEnv("PROMPTPLAY_AI_ENABLED", "false");
    const out = await lines(await call());
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ type: "result", result: { ok: false, kind: "ai_paused", message: DENY_MESSAGES.paused } });
  });

  it("storage failure: denied before the pipeline (fail closed)", async () => {
    const blocker = join(mkdtempSync(join(tmpdir(), "pp-blocked-")), "file");
    writeFileSync(blocker, "x");
    vi.stubEnv("PROMPTPLAY_DATA_DIR", join(blocker, "sub")); // a path below a file cannot be created
    // Closed access checks the session against the same storage, so the request is already refused at the
    // door (401); either way nothing reaches the pipeline.
    const res = await call();
    if (res.status === 401) { expect(await res.json()).toEqual({ error: "unauthorized" }); return; }
    const out = await lines(res);
    expect(out).toEqual([{ type: "result", result: { ok: false, kind: "ai_unavailable", message: DENY_MESSAGES.unavailable } }]);
  });

  it("per-tester daily limit at the route", async () => {
    vi.stubEnv("PROMPTPLAY_LIMIT_PER_DAY", "1");
    expect((await lines(await call())).at(-1).result.kind).toBe("safety_unavailable"); // reached the pipeline (no AI key ⇒ fails closed there)
    expect((await lines(await call())).at(-1).result).toMatchObject({ ok: false, kind: "rate_limited", message: DENY_MESSAGES.tester_day });
  });

  it("oversized bodies are refused before being read in full", async () => {
    const res = await game.POST(new Request("http://localhost/api/game", { method: "POST", body: "x".repeat(40_000), headers: { cookie: cookie(), "content-length": "40000" } }));
    expect(res.status).toBe(413);
    const streamed = await game.POST(new Request("http://localhost/api/game", { method: "POST", body: "x".repeat(40_000), headers: { cookie: cookie() } }));
    expect(streamed.status).toBe(413);
  });

  it("the gate-off development path is unchanged: no limiter", async () => {
    vi.unstubAllEnvs();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("PROMPTPLAY_INVITES", "");
    vi.stubEnv("PROMPTPLAY_AI_ENABLED", "false"); // would deny if the limiter were active
    const out = await lines(await game.POST(new Request("http://localhost/api/game", { method: "POST", body: JSON.stringify({ action: "create", prompt: "A lava game" }) })));
    expect(out.at(-1).result.kind).toBe("safety_unavailable");
  });
});
