import { isAdmin } from "@/server/alpha/accounts";
import { json, readJson, sameOrigin } from "@/server/alpha/access-api";
import { alphaConfig } from "@/server/alpha/config";
import { requireTester } from "@/server/alpha/guard";
import { fanPagesEnabled } from "@/server/fan/store";
import { scoutStore } from "@/server/fan/scout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/scout/request {key, labelName, contact, message} → a label asks for contact with a maker. Labels only. */
export async function POST(request: Request): Promise<Response> {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return json({ error: "not_found" }, 404);
  const s = scoutStore();
  if (!s.isLabel(auth.tid)) return isAdmin(auth.session, alphaConfig()) ? json({ error: "not_label" }, 403) : json({ error: "not_found" }, 404);
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const body = await readJson(request, 2_000);
  if (!body) return json({ error: "invalid" }, 400);
  const r = s.request(auth.tid, body.key, body);
  if (typeof r === "string") return json({ error: r }, r === "not_found" ? 404 : r === "limit" ? 429 : r === "duplicate" ? 409 : 400);
  return json({ ok: true });
}
