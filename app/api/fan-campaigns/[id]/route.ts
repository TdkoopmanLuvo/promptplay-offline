import { requireTester, youthBlocked } from "@/server/alpha/guard";
import { fanPagesEnabled, fanStore } from "@/server/fan/store";
import { fanErrorResponse } from "@/server/fan/http";
import { readBodyCapped } from "@/server/alpha/body";

/** DELETE /api/fan-campaigns/:id → the owner removes the fan game and its audio at once. */
export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id } = await ctx.params;
  const r = fanStore().remove(id, auth.tid);
  if (r !== true) return fanErrorResponse(r === false ? "not_found" : r);
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}

/** PATCH /api/fan-campaigns/:id {listed} → the owner puts the game in the public gallery (/games) or takes it out. */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id } = await ctx.params;
  const youth = youthBlocked(auth.tid);
  if (youth) return youth;
  const raw = await readBodyCapped(request, 1_000);
  let body: Record<string, unknown> | null = null;
  try { body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null; } catch { body = null; }
  if (!body) return fanErrorResponse("invalid");
  const m = fanStore().setListed(auth.tid, id, body.listed);
  if (typeof m === "string") return fanErrorResponse(m);
  return Response.json({ ok: true, listed: m.listed === true }, { headers: { "Cache-Control": "no-store" } });
}
