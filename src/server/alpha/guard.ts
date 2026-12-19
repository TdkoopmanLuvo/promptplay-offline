import "server-only";
import { createHmac } from "node:crypto";
import { isYouth, sessionActive } from "./accounts";
import { alphaConfig, type AlphaConfig } from "./config";
import { SESSION_COOKIE, verifySession, type Session } from "./session";

/**
 * Server-side authorization for route handlers. proxy.ts only does an
 * optimistic redirect; every API that does work checks the session itself
 * (Next.js: Proxy "should not be used as a full session management or
 * authorization solution").
 */

/**
 * Music workers have no session: every route under this path checks the worker token itself
 * (src/music-engine/server.ts workerAuthorized) and answers 401 without it. Nothing else is opened.
 */
export const WORKER_API = "/api/music-engine/worker";

/**
 * Closed access: only the access page (request access, sign in), the privacy notice, the access API and the
 * health check are open. Every game, room, challenge, music, mixer and video page, every API and every
 * preview needs an approved session.
 */
export const PUBLIC_PATHS = ["/access", "/privacy", "/api/access", "/api/health", "/robots.txt", "/favicon.ico", "/manifest.webmanifest", "/icon1.png", "/icon2.png", "/apple-icon.png", WORKER_API] as const;

/**
 * Fan games (src/server/fan/store.ts): with PROMPTPLAY_FAN_PAGES=true, an artist's published game can be played
 * without a code at /fan/<id>. Only playing: the page and its read-only API, nothing that makes or changes games.
 * Off by default, so merging this changes nothing until the flag is set. /shared (10 Dec 2026): a game someone
 * shared by private link can be played by friends without a code; the game lives only in the link (#fragment),
 * the server never sees it, and making or editing still needs a code. /room and /api/rooms: friends join a live
 * room through its invite link; starting a room needs a code (checked in the route).
 */
export const FAN_PATHS = ["/fan", "/api/fan-public", "/maak", "/games", "/speellijst", "/nieuws", "/shared", "/room", "/api/rooms"] as const;
export const fanPagesEnabled = (env: Record<string, string | undefined> = process.env) => env.PROMPTPLAY_FAN_PAGES === "true";

export function isPublicPath(pathname: string): boolean {
  const under = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  return pathname.startsWith("/_next/") || PUBLIC_PATHS.some(under) || (fanPagesEnabled() && FAN_PATHS.some(under));
}

/** A signed, unexpired and still allowed session (code tester or approved e-mail account), or null. */
export function activeSession(cookie: string | null | undefined, nowSec = Math.floor(Date.now() / 1000), cfg: AlphaConfig = alphaConfig()): Session | null {
  return verifySession(cookie, nowSec, cfg, sessionActive);
}

/** Read one cookie from a Cookie header without depending on Next request helpers. */
export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export type Authorized = { ok: true; tid: string; session: Session | null };

/**
 * The tester behind a request, or a 401 response. When the gate is disabled
 * (development and tests without invites) every request is the "local" actor,
 * exactly as before Milestone 6B.
 */
export function requireTester(request: Request, nowSec = Math.floor(Date.now() / 1000)): Authorized | { ok: false; response: Response } {
  const cfg = alphaConfig();
  if (!cfg.gateEnabled) {
    if (process.env.PROMPTPLAY_PUBLIC_ACCESS === "true") {
      const secret = process.env.PROMPTPLAY_AUDIT_HASH_KEY || process.env.PROMPTPLAY_INVITE_PEPPER;
      if (!secret || secret.length < 32) return {ok:false,response:Response.json({error:"unavailable"},{status:503})};
      // Caddy overwrites X-Forwarded-For with the real peer address. Never trust a caller-supplied Fly header.
      const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      const tid = "p-" + createHmac("sha256",secret).update(address).digest("hex").slice(0,24);
      return {ok:true,tid,session:null};
    }
    return { ok: true, tid: "local", session: null };
  }
  const session = activeSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE), nowSec, cfg);
  if (!session) return { ok: false, response: Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } }) };
  return { ok: true, tid: session.tid, session };
}

/**
 * Jeugdmodus: pupils under 18 (codes from a youth class group) cannot publish anything or appear on a public
 * ranking. Routes that make something public call this after requireTester; null means go ahead.
 */
export function youthBlocked(tid: string, cfg: AlphaConfig = alphaConfig()): Response | null {
  if (!cfg.gateEnabled || !isYouth(tid, cfg)) return null;
  return Response.json({ error: "youth_not_public" }, { status: 403, headers: { "Cache-Control": "no-store" } });
}

/**
 * Jeugdmodus and the AI provider (11 Dec 2026): pupils under 18 only use the local PromptPlay AI (Ollama). Google's
 * Gemini API terms forbid services directed at or likely to be used by people under 18 (see
 * docs/plans/legal-minors-ai-providers.md). True means: do not send this pupil's request to the cloud provider.
 * Fails closed: isYouth reports true when the account store cannot be read.
 */
export function youthCloudAiBlocked(tid: string, provider: string, cfg: AlphaConfig = alphaConfig()): boolean {
  if (provider === "ollama" || !cfg.gateEnabled) return false;
  return isYouth(tid, cfg);
}
