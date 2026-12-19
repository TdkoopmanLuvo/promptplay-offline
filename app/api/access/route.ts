import { z } from "zod";
import { accessStore, isYouth } from "@/server/alpha/accounts";
import { activeSession, readCookie } from "@/server/alpha/guard";
import { alphaConfig } from "@/server/alpha/config";
import { SESSION_COOKIE, sessionCookieAttributes, signSession, testerForCode } from "@/server/alpha/session";
import { accessThrottle, clientKey } from "@/server/alpha/throttle";

/**
 * POST /api/access — exchange an invite code (from PROMPTPLAY_INVITES, or a personal invitation made in
 * /admin/access) for a signed session cookie. Revoked codes do not work.
 * Requires explicit confirmation of being 18+ and having read the privacy notice. Jeugdmodus: a pupil under 18
 * confirms instead that the code came from school (adult: false, school: true); that only works with a code from
 * a class group for under-18s, whose school arranged consent.
 * DELETE /api/access — sign out (clears the cookie).
 *
 * Responses never reveal whether a code exists, which tester it belongs to,
 * or why configuration is missing.
 */

const Body = z
  .object({ code: z.string().max(200), adult: z.boolean(), school: z.boolean().optional(), privacy: z.literal(true) })
  .refine((b) => b.adult || b.school === true);

function cookieHeader(value: string, maxAge: number): string {
  const a = sessionCookieAttributes(maxAge);
  return `${SESSION_COOKIE}=${value}; Path=${a.path}; Max-Age=${a.maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extra } });

export async function POST(request: Request): Promise<Response> {
  if (process.env.PROMPTPLAY_PUBLIC_ACCESS === "true") return json({error:"no_code_needed"},410);
  const key = clientKey(request);
  if (accessThrottle.blocked(key)) return json({ error: "too_many_attempts" }, 429);
  const text = await request.text().catch(() => "");
  if (text.length > 2_000) return json({ error: "bad_request" }, 400);
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(JSON.parse(text));
  } catch {
    // Missing consent counts as a bad request, not as a failed code attempt.
    return json({ error: "consent_required" }, 400);
  }
  const cfg = alphaConfig();
  let tid: string | null = null;
  if (cfg.gateEnabled) {
    try {
      const store = accessStore(cfg);
      const fromEnv = testerForCode(body.code, cfg);
      tid = fromEnv ? (store && !store.testerRevoked(fromEnv) ? fromEnv : null) : (store?.tidForCode(body.code) ?? null);
    } catch {
      tid = null; // storage problem: deny (fail closed)
    }
  }
  if (!tid) {
    accessThrottle.fail(key);
    return json({ error: "invalid_code" }, 401);
  }
  if (!body.adult) {
    let youth = false;
    try { youth = accessStore(cfg)?.youthTester(tid) ?? false; } catch { youth = false; }
    if (!youth) {
      accessThrottle.fail(key);
      return json({ error: "adult_required" }, 403);
    }
  }
  const value = signSession(tid, Math.floor(Date.now() / 1000), cfg);
  return json({ ok: true }, 200, { "Set-Cookie": cookieHeader(value, sessionCookieAttributes().maxAge) });
}

export async function DELETE(): Promise<Response> {
  return json({ ok: true }, 200, { "Set-Cookie": cookieHeader("", 0) });
}

/** GET /api/access → { youth } for the signed-in session: the studio hides public features for pupils under 18. */
export async function GET(request: Request): Promise<Response> {
  const session = activeSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE));
  return json({ youth: session ? isYouth(session.tid) : false }, 200);
}
