import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alphaConfig } from "@/server/alpha/config";
import { isPublicPath, readCookie, requireTester } from "@/server/alpha/guard";
import { SESSION_COOKIE, signSession } from "@/server/alpha/session";
import { FailureThrottle } from "@/server/alpha/throttle";
import { alphaEnv, CODE_T1 } from "./helpers";

/**
 * Access control end to end at the handler level: proxy.ts, POST/DELETE
 * /api/access, and the route-level check in POST /api/game (which must hold
 * even when the proxy is bypassed). No network, no AI key.
 */

function setEnv(env: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
}
const nowSec = () => Math.floor(Date.now() / 1000);
const validCookie = () => `${SESSION_COOKIE}=${signSession("t1", nowSec(), alphaConfig())}`;
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${url}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "x-forwarded-for": "203.0.113.7", ...headers } });

let proxy: typeof import("../../proxy").proxy;
let access: typeof import("../../app/api/access/route");
let game: typeof import("../../app/api/game/route");

beforeEach(async () => {
  vi.unstubAllEnvs();
  setEnv({ ...alphaEnv(), GEMINI_API_KEY: "" });
  ({ proxy } = await import("../../proxy"));
  access = await import("../../app/api/access/route");
  game = await import("../../app/api/game/route");
  const { accessThrottle } = await import("@/server/alpha/throttle");
  (accessThrottle as unknown as { failures: Map<string, number[]> }).failures.clear();
});
afterEach(() => vi.unstubAllEnvs());

describe("proxy (optimistic gate)", () => {
  it("redirects pages without a session to /access", () => {
    expect(proxy(new NextRequest("http://localhost/")).headers.get("location")).toBe("http://localhost/access");
    for (const path of ["/anything", "/api-docs"]) {
      const res = proxy(new NextRequest(`http://localhost${path}`));
      expect(res.status, path).toBe(307);
      expect(res.headers.get("location"), path).toBe(`http://localhost/access?next=${encodeURIComponent(path)}`);
    }
  });
  it("keeps the asked page for after the sign-in, and sends links with trailing punctuation to the page itself", () => {
    expect(proxy(new NextRequest("http://localhost/admin/access")).headers.get("location")).toBe("http://localhost/access?next=%2Fadmin%2Faccess");
    for (const tail of [".", ",", ").", "%2E"]) {
      const res = proxy(new NextRequest(`http://localhost/admin/access${tail}`));
      expect(res.status, tail).toBe(308);
      expect(res.headers.get("location"), tail).toBe("http://localhost/admin/access");
    }
    expect(proxy(new NextRequest("http://localhost/api/access.", { method: "POST" })).status).not.toBe(308);
  });

  it("answers 401 for APIs without a session", async () => {
    for (const path of ["/api/game", "/api/feedback", "/api/dev/metrics"]) {
      const res = proxy(new NextRequest(`http://localhost${path}`, { method: "POST" }));
      expect(res.status, path).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("lets a valid session through", () => {
    const res = proxy(new NextRequest("http://localhost/", { headers: { cookie: validCookie() } }));
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("rejects a tampered cookie", () => {
    const res = proxy(new NextRequest("http://localhost/", { headers: { cookie: `${validCookie()}x` } }));
    expect(res.status).toBe(307);
  });

  it("keeps the access page, privacy notice, sign-in API, health check and static assets public", () => {
    for (const p of ["/access", "/privacy", "/api/access", "/api/health", "/robots.txt", "/manifest.webmanifest", "/icon1.png", "/icon2.png", "/apple-icon.png", "/_next/static/chunk.js"]) {
      expect(isPublicPath(p), p).toBe(true);
      expect(proxy(new NextRequest(`http://localhost${p}`)).headers.get("x-middleware-next"), p).toBe("1");
    }
    for (const p of ["/", "/accessx", "/api/game", "/privacy-old", "/api/feedback"]) expect(isPublicPath(p), p).toBe(false);
  });

  it("closed access: rooms, challenges, music, mixer, video, admin and previews all need a session", () => {
    for (const p of ["/room", "/api/rooms", "/challenge/neon-escape", "/challenge", "/music", "/music/mix", "/music/video", "/shared", "/admin/access", "/api/admin/access", "/sponsor-preview", "/api/game", "/api/music-plan", "/api/music-edit", "/api/dj-plan", "/api/dev/metrics", "/"]) {
      expect(isPublicPath(p), p).toBe(false);
      const res = proxy(new NextRequest(`http://localhost${p}`));
      expect(res.headers.get("x-middleware-next"), p).toBeNull();
      expect([307, 401], p).toContain(res.status);
    }
    expect(isPublicPath("/api/access/email")).toBe(true);
    expect(isPublicPath("/api/access/confirm")).toBe(true);
  });

  it("is a no-op when the gate is disabled (development without invites)", () => {
    vi.unstubAllEnvs();
    setEnv({ NODE_ENV: "development", PROMPTPLAY_INVITES: "" });
    expect(proxy(new NextRequest("http://localhost/")).headers.get("x-middleware-next")).toBe("1");
  });

  it("locks everything in production when access is not configured (fail closed)", () => {
    vi.unstubAllEnvs();
    setEnv({ NODE_ENV: "production", PROMPTPLAY_INVITES: "", PROMPTPLAY_SESSION_SECRET: "", PROMPTPLAY_INVITE_PEPPER: "" });
    expect(proxy(new NextRequest("http://localhost/")).status).toBe(307);
  });
});

describe("POST /api/access", () => {
  it("a valid code with both confirmations sets a signed, HttpOnly, Secure, SameSite=Lax cookie", async () => {
    const res = await access.POST(post("/api/access", { code: CODE_T1, adult: true, privacy: true }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+;`));
    for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", `Max-Age=${14 * 24 * 3600}`]) expect(cookie).toContain(attr);
    // The issued cookie is accepted by the API guard.
    const value = cookie.split(";")[0]!;
    expect(requireTester(new Request("http://localhost/api/game", { headers: { cookie: value } }))).toMatchObject({ ok: true, tid: "t1" });
  });

  it.each([
    ["missing adult confirmation", { code: CODE_T1, privacy: true }],
    ["missing privacy confirmation", { code: CODE_T1, adult: true }],
    ["confirmation not literally true", { code: CODE_T1, adult: "yes", privacy: true }],
  ])("%s → 400, no cookie", async (_n, body) => {
    const res = await access.POST(post("/api/access", body));
    expect(res.status).toBe(400);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("a wrong code → generic 401, no cookie, no hint", async () => {
    const res = await access.POST(post("/api/access", { code: "WRONG-CODE-WRONG-CODE-WRONG", adult: true, privacy: true }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "invalid_code" });
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("throttles the 11th failed attempt from one address within 15 minutes, even with the right code", async () => {
    for (let i = 0; i < 10; i++) expect((await access.POST(post("/api/access", { code: `WRONG-${i}-AAAAAAAAAAAAAAAAAA`, adult: true, privacy: true }))).status).toBe(401);
    expect((await access.POST(post("/api/access", { code: CODE_T1, adult: true, privacy: true }))).status).toBe(429);
    // Another address is not affected by this one's failures.
    expect((await access.POST(post("/api/access", { code: CODE_T1, adult: true, privacy: true }, { "x-forwarded-for": "198.51.100.2" }))).status).toBe(200);
  });

  it("rejects oversized and malformed bodies", async () => {
    expect((await access.POST(post("/api/access", "x".repeat(3000)))).status).toBe(400);
    expect((await access.POST(post("/api/access", "{not json"))).status).toBe(400);
  });

  it("issues no cookie in production without configuration (fail closed)", async () => {
    vi.unstubAllEnvs();
    setEnv({ NODE_ENV: "production", PROMPTPLAY_INVITES: "", PROMPTPLAY_SESSION_SECRET: "", PROMPTPLAY_INVITE_PEPPER: "" });
    const res = await access.POST(post("/api/access", { code: CODE_T1, adult: true, privacy: true }));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("DELETE clears the cookie", async () => {
    const res = await access.DELETE();
    expect(res.headers.get("set-cookie")).toMatch(/^pp_session=; .*Max-Age=0/);
  });
});

describe("POST /api/game checks the session itself (proxy bypassed)", () => {
  const body = JSON.stringify({ action: "create", prompt: "A lava game" });

  it("401 without a cookie, before reading the body or touching the pipeline", async () => {
    const res = await game.POST(new Request("http://localhost/api/game", { method: "POST", body }));
    expect(res.status).toBe(401);
  });

  it("401 with a forged cookie", async () => {
    const res = await game.POST(new Request("http://localhost/api/game", { method: "POST", body, headers: { cookie: `${SESSION_COOKIE}=abc.def` } }));
    expect(res.status).toBe(401);
  });

  it("accepted with a valid session (then fails closed without an AI key, as before)", async () => {
    const res = await game.POST(new Request("http://localhost/api/game", { method: "POST", body, headers: { cookie: validCookie() } }));
    expect(res.status).toBe(200);
    const last = (await res.text()).trim().split("\n").map((l) => JSON.parse(l)).at(-1);
    expect(last.result).toMatchObject({ ok: false, kind: "safety_unavailable" });
  });
});

describe("helpers", () => {
  it("readCookie finds the cookie among others", () => {
    expect(readCookie("a=1; pp_session=x.y; b=2", "pp_session")).toBe("x.y");
    expect(readCookie(null, "pp_session")).toBeNull();
  });

  it("the failure throttle has a global bucket against distributed guessing", () => {
    const t = new FailureThrottle({ max: 100, windowMs: 1000 }, { max: 3, windowMs: 1000 });
    t.fail("a", 0);
    t.fail("b", 0);
    t.fail("c", 0);
    expect(t.blocked("d", 1)).toBe(true);
    expect(t.blocked("d", 2000)).toBe(false);
  });
});

describe("public access without a code", () => {
  it("opens pages and creates a pseudonymous, per-address AI actor", () => {
    vi.stubEnv("PROMPTPLAY_PUBLIC_ACCESS","true");
    vi.stubEnv("NODE_ENV","production");
    expect(alphaConfig().gateEnabled).toBe(false);
    expect(proxy(new NextRequest("http://localhost/")).headers.get("x-middleware-next")).toBe("1");
    expect(proxy(new NextRequest("http://localhost/party")).headers.get("x-middleware-next")).toBe("1");
    const first=requireTester(post("/api/game",{action:"create",prompt:"a coin race"}));
    const same=requireTester(post("/api/game",{action:"create",prompt:"another game"}));
    const other=requireTester(post("/api/game",{action:"create",prompt:"another game"},{"x-forwarded-for":"198.51.100.2"}));
    const spoofed=requireTester(post("/api/game",{action:"create",prompt:"another game"},{"fly-client-ip":"192.0.2.99"}));
    expect(first.ok).toBe(true);expect(same.ok).toBe(true);expect(other.ok).toBe(true);expect(spoofed.ok).toBe(true);
    if(first.ok && spoofed.ok) expect(spoofed.tid).toBe(first.tid);
    if(first.ok && same.ok && other.ok) {
      expect(first.tid).toBe(same.tid);
      expect(other.tid).not.toBe(first.tid);
      expect(first.tid).toMatch(/^p-[0-9a-f]{24}$/);
      expect(first.tid).not.toContain("203.0.113.7");
    }
  });
  it("fails closed for AI without a hash secret", () => {
    vi.stubEnv("PROMPTPLAY_PUBLIC_ACCESS","true");
    vi.stubEnv("PROMPTPLAY_AUDIT_HASH_KEY","");
    vi.stubEnv("PROMPTPLAY_INVITE_PEPPER","");
    const result=requireTester(post("/api/game",{action:"create",prompt:"a game"}));
    expect(result.ok).toBe(false);
    if(!result.ok) expect(result.response.status).toBe(503);
  });
  it("keeps the public AI global kill switch and rate limit", async () => {
    vi.stubEnv("PROMPTPLAY_PUBLIC_ACCESS","true");
    vi.stubEnv("PROMPTPLAY_AI_ENABLED","false");
    const res=await game.POST(post("/api/game",{action:"create",prompt:"a coin race"}));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("ai_paused");
  });
});
