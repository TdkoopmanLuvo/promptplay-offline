import { requireTester } from "@/server/alpha/guard";
import { readBodyCapped } from "@/server/alpha/body";
import { MusicFeedbackSchema } from "@/music-engine/contract";
import { musicQueue, NO_STORE } from "@/music-engine/server";
import { libraryEntry } from "@/music-engine/library";

/**
 * POST /api/music-engine/library/:id/feedback  { consent: true, rating 1–5, heard?, accents? } → { ok }
 * A player's own rating of a ready-made library soundtrack, only with consent; stored without anything about
 * the player (MusicJobQueue.libraryFeedback).
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const entry = /^[a-z0-9-]{2,40}$/u.test(id) ? libraryEntry(id) : null;
  if (!entry) return Response.json({ ok: false }, { status: 404, headers: NO_STORE });
  const text = await readBodyCapped(request, 1_000);
  if (text === null) return Response.json({ error: "too_large" }, { status: 413 });
  let parsed;
  try { parsed = MusicFeedbackSchema.safeParse(JSON.parse(text)); } catch { parsed = null; }
  if (!parsed?.success) return Response.json({ ok: false }, { status: 400, headers: NO_STORE });
  const r = musicQueue().libraryFeedback(auth.tid, { id: entry.id, style: entry.music.style, pack: entry.pack, seconds: entry.seconds, device: entry.device }, parsed.data);
  return Response.json({ ok: true, already: r === "already" }, { headers: NO_STORE });
}
