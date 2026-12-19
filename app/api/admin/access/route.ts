import { accessStore, endOfDayAmsterdam, isAdmin } from "@/server/alpha/accounts";
import { mails, sendMail } from "@/server/alpha/mail";
import { json, readJson, sameOrigin } from "@/server/alpha/access-api";
import { alphaConfig } from "@/server/alpha/config";
import { activeSession, readCookie } from "@/server/alpha/guard";
import { SESSION_COOKIE } from "@/server/alpha/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/access — admin only, same origin. Anyone else gets 404, as if it did not exist.
 *   { action: "approve", id }          → { code, mailed } a new personal invitation, shown once (an older one stops
 *                                        working) and mailed to the person once; mailed:false = the admin sends it
 *   { action: "reject" | "delete", id } a request (reject also ends its access; delete removes all its data)
 *   { action: "revoke-invite", tid }   a personal invitation
 *   { action: "revoke-tester" | "restore-tester", tid }   a tester with a code from PROMPTPLAY_INVITES
 *   { action: "create-class", name, count, until }  klasmodus: `count` codes (1–40) for one class group that work
 *                                        until the end of `until` (YYYY-MM-DD, Amsterdam time) → { codes, group }, shown once
 *   { action: "revoke-class", id }     end a class group now: all its codes stop working
 */
export async function POST(request: Request): Promise<Response> {
  const cfg = alphaConfig();
  const session = activeSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE), Math.floor(Date.now() / 1000), cfg);
  if (!cfg.gateEnabled) return json({ error: "not_found" }, 404);
  // Signed in, but not with an admin code: say so (the page shows how to switch), instead of a bare 404.
  if (!isAdmin(session, cfg)) return session ? json({ error: "not_admin" }, 403) : json({ error: "not_found" }, 404);
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const store = accessStore(cfg);
  const body = await readJson(request);
  if (!store || !body) return json({ error: "bad_request" }, 400);
  const now = Math.floor(Date.now() / 1000);
  const action = String(body.action ?? "");
  const id = String(body.id ?? "");
  const tid = String(body.tid ?? "");
  try {
    switch (action) {
      case "approve": {
        const made = store.approve(id, now);
        if (!made) return json({ error: "not_found" }, 404);
        const to = store.request(id)?.email;
        const mailed = to ? await sendMail(mails.invite(to, made.code)) : false;
        return json({ ok: true, code: made.code, tid: made.invite.tid, mailed });
      }
      case "reject": return store.reject(id, now) ? json({ ok: true }) : json({ error: "not_found" }, 404);
      case "delete": return store.deleteRequest(id) ? json({ ok: true }) : json({ error: "not_found" }, 404);
      case "revoke-invite":
        if (tid === session!.tid) return json({ error: "own_access" }, 409);
        return store.revokeInvite(tid, now) ? json({ ok: true }) : json({ error: "not_found" }, 404);
      case "revoke-tester":
      case "restore-tester":
        if (!cfg.invites.some((i) => i.tid === tid)) return json({ error: "not_found" }, 404);
        if (tid === session!.tid) return json({ error: "own_access" }, 409);
        store.setTesterRevoked(tid, action === "revoke-tester", now);
        return json({ ok: true });
      case "create-class": {
        const until = String(body.until ?? "");
        const expiresAt = endOfDayAmsterdam(until);
        // Jeugdmodus: a group for pupils under 18 only when the admin confirms the school arranged consent.
        const youth = body.youth === true;
        if (youth && body.schoolConsent !== true) return json({ error: "invalid" }, 400);
        const made = expiresAt === null ? "invalid" : store.createClass(String(body.name ?? ""), Number(body.count), expiresAt, now, youth);
        if (made === "invalid") return json({ error: "invalid" }, 400);
        if (made === "too_many") return json({ error: "too_many" }, 409);
        return json({ ok: true, group: made.group, codes: made.codes.map((c) => c.code) });
      }
      case "revoke-class": return store.revokeClass(id, now) ? json({ ok: true }) : json({ error: "not_found" }, 404);
      default: return json({ error: "bad_request" }, 400);
    }
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}

