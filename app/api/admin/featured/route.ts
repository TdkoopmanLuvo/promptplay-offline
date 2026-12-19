import { isAdmin } from "@/server/alpha/accounts";
import { json, readJson, sameOrigin } from "@/server/alpha/access-api";
import { alphaConfig } from "@/server/alpha/config";
import { activeSession, readCookie } from "@/server/alpha/guard";
import { SESSION_COOKIE } from "@/server/alpha/session";
import { fanPagesEnabled, fanStore } from "@/server/fan/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/featured {id, featured} — admin only, same origin; anyone else gets 404. Recommends a fan game
 * in the gallery (/games) or stops recommending it. Only games the maker put in the gallery can be recommended.
 */
export async function POST(request: Request): Promise<Response> {
  const cfg = alphaConfig();
  const session = activeSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE), Math.floor(Date.now() / 1000), cfg);
  if (!cfg.gateEnabled || !fanPagesEnabled()) return json({ error: "not_found" }, 404);
  if (!isAdmin(session, cfg)) return session ? json({ error: "not_admin" }, 403) : json({ error: "not_found" }, 404);
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const body = await readJson(request);
  if (!body || typeof body.id !== "string") return json({ error: "bad_request" }, 400);
  const m = fanStore().setFeatured(body.id, body.featured);
  if (typeof m === "string") return json({ error: m }, m === "not_found" ? 404 : m === "forbidden" ? 409 : 400);
  return json({ ok: true, featured: m.featured === true });
}
