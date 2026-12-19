import { requireTester, youthBlocked } from "@/server/alpha/guard";
import { readBodyCapped } from "@/server/alpha/body";
import { fanPagesEnabled, fanStore, playable } from "@/server/fan/store";
import { fanErrorResponse } from "@/server/fan/http";
import { makerStats } from "@/server/fan/stats";
import { makerLevel } from "@/ui/maker-level";

/** POST /api/fan-campaigns → a new fan game (game, music settings, tempo, artist name, rights confirmed). Audio follows per slot. */
export async function POST(request: Request) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const youth = youthBlocked(auth.tid);
  if (youth) return youth;
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const raw = await readBodyCapped(request, 64_000);
  let body: Record<string, unknown> | null = null;
  try { body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null; } catch { body = null; }
  if (!body) return fanErrorResponse("invalid");
  const m = fanStore().create(auth.tid, body);
  if (typeof m === "string") return fanErrorResponse(m);
  return Response.json({ ok: true, id: m.id, path: `/fan/${m.id}` }, { headers: { "Cache-Control": "no-store" } });
}

/** GET /api/fan-campaigns → this maker's own fan games, with play counts. */
export async function GET(request: Request) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const store = fanStore();
  const own = store.all().filter((m) => m.owner === auth.tid);
  const now = Date.now();
  const inList = new Set([...store.speellijst(now).entries, ...store.speellijst(now - 7 * 864e5).entries].map((e) => e.id));
  const stats = makerStats(own, inList);
  const mine = own.map((m) => ({ id: m.id, title: m.title, artist: m.artist, created: m.created, plays: m.plays, files: Object.keys(m.files), links: m.links ?? {}, clicks: m.clicks ?? {}, returning: m.returning ?? 0, songTitle: m.songTitle ?? null, artistScore: m.artistScore ?? null, role: m.role ?? "music", credits: m.credits ?? [], photo: Boolean(m.photo), playable: playable(m), listed: m.listed === true }));
  return Response.json({ ok: true, campaigns: mine, stats, level: makerLevel(stats) }, { headers: { "Cache-Control": "no-store" } });
}

export const dynamic = "force-dynamic";
