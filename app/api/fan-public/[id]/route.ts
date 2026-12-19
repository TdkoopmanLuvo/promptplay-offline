import { fanPagesEnabled, fanStore, playable, publicView } from "@/server/fan/store";
import { fanErrorResponse } from "@/server/fan/http";
import { deviceOf, fairCounter } from "@/server/fan/fair-count";

/** GET /api/fan-public/:id → the fan game (game, music settings, tempo, which audio exists). No code needed. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id } = await ctx.params;
  const m = fanStore().read(id);
  if (!m || !playable(m)) return fanErrorResponse("not_found");
  return Response.json({ ok: true, game: publicView(m) }, { headers: { "Cache-Control": "public, max-age=30" } });
}

/**
 * POST /api/fan-public/:id → one play; with ?click=<link> one click on a follow link. Counters only; nothing about the
 * fan is kept. Counted fairly: at most once per device per game per day (src/server/fan/fair-count.ts).
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id } = await ctx.params;
  const params = new URL(request.url).searchParams;
  const click = params.get("click");
  const { address, agent } = deviceOf(request);
  if (fairCounter().allow(address, agent, id, click ? `click:${click.slice(0, 20)}` : "play")) {
    if (click) fanStore().clicked(id, click);
    else fanStore().played(id, params.get("again") === "1");
  }
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
