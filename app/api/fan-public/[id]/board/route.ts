import { fanPagesEnabled, fanStore, playable } from "@/server/fan/store";
import { fanErrorResponse } from "@/server/fan/http";
import { BOARD_SHOW, rankable } from "@/server/fan/board";
import { activeSession, readCookie, youthBlocked } from "@/server/alpha/guard";
import { SESSION_COOKIE } from "@/server/alpha/session";

/** GET /api/fan-public/:id/board → the top of the ranking (made-up names, points, level, day). No code needed. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id } = await ctx.params;
  const m = fanStore().read(id);
  if (!m || !playable(m)) return fanErrorResponse("not_found");
  return Response.json({ ok: true, rankable: rankable(m.spec), board: fanStore().board(id).slice(0, BOARD_SHOW) }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/fan-public/:id/board {name, levels} → the server replays the recorded keys of every level and puts the
 * points it counts on the ranking. The name must be one of the made-up names; a fan cannot type one.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  // Jeugdmodus: a signed-in pupil under 18 plays, but does not go on the public ranking.
  const session = activeSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE));
  const youth = session ? youthBlocked(session.tid) : null;
  if (youth) return youth;
  const { id } = await ctx.params;
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 600_000) return fanErrorResponse("too_big");
  const text = await request.text().catch(() => "");
  if (text.length > 600_000) return fanErrorResponse("too_big");
  let body: { name?: unknown; levels?: unknown } = {};
  try { body = JSON.parse(text) as typeof body; } catch { return fanErrorResponse("invalid"); }
  const r = fanStore().submitRun(id, body);
  if (typeof r === "string") return fanErrorResponse(r);
  return Response.json({ ok: true, entry: r.entry, place: r.place, board: r.board.slice(0, BOARD_SHOW) }, { headers: { "Cache-Control": "no-store" } });
}
