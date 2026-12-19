import { isAdmin } from "@/server/alpha/accounts";
import { json, readJson, sameOrigin } from "@/server/alpha/access-api";
import { alphaConfig } from "@/server/alpha/config";
import { activeSession, readCookie } from "@/server/alpha/guard";
import { SESSION_COOKIE } from "@/server/alpha/session";
import { fanPagesEnabled } from "@/server/fan/store";
import { scoutStore } from "@/server/fan/scout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/admin/labels {tid, name | null} — admin only: marks an access code (by its id) as a label, or unmarks it. */
export async function POST(request: Request): Promise<Response> {
  const cfg = alphaConfig();
  const session = activeSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE), Math.floor(Date.now() / 1000), cfg);
  if (!cfg.gateEnabled || !fanPagesEnabled()) return json({ error: "not_found" }, 404);
  if (!isAdmin(session, cfg)) return session ? json({ error: "not_admin" }, 403) : json({ error: "not_found" }, 404);
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const body = await readJson(request);
  if (!body || typeof body.tid !== "string") return json({ error: "bad_request" }, 400);
  const r = scoutStore().setLabel(body.tid, typeof body.name === "string" ? body.name : null);
  if (r === "invalid") return json({ error: "invalid" }, 400);
  return json({ ok: true, label: r });
}
