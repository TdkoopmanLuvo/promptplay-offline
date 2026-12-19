import { json, readJson, sameOrigin } from "@/server/alpha/access-api";
import { requireTester, youthBlocked } from "@/server/alpha/guard";
import { fanPagesEnabled } from "@/server/fan/store";
import { SCOUT_FROM, scoutStore } from "@/server/fan/scout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/scout/profile → the maker's own scout profile, whether they can be visible, and contact requests from labels. */
export async function GET(request: Request): Promise<Response> {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return json({ error: "disabled" }, 404);
  const s = scoutStore();
  const level = s.levelOf(auth.tid);
  return json({ ok: true, profile: s.profile(auth.tid), eligible: SCOUT_FROM.includes(level), requests: s.requestsFor(auth.tid) });
}

/** PUT /api/scout/profile {visible, adult, genre, region, about} → visible to labels only from Goud and only 18+. */
export async function PUT(request: Request): Promise<Response> {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return json({ error: "disabled" }, 404);
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const youth = youthBlocked(auth.tid);
  if (youth) return youth;
  const body = await readJson(request, 2_000);
  if (!body) return json({ error: "invalid" }, 400);
  const p = scoutStore().setProfile(auth.tid, body);
  if (typeof p === "string") return json({ error: p }, p === "not_eligible" ? 409 : 400);
  return json({ ok: true, profile: p });
}

/** PATCH /api/scout/profile {id, status: "interested" | "declined"} → the maker's answer to a label's request. */
export async function PATCH(request: Request): Promise<Response> {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return json({ error: "disabled" }, 404);
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const youth = youthBlocked(auth.tid);
  if (youth) return youth;
  const body = await readJson(request, 500);
  if (!body || typeof body.id !== "string") return json({ error: "invalid" }, 400);
  const r = scoutStore().setStatus(auth.tid, body.id, body.status);
  if (typeof r === "string") return json({ error: r }, r === "not_found" ? 404 : 400);
  return json({ ok: true, status: r.status });
}
