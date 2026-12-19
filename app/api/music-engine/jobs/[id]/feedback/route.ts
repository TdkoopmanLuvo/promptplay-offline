import { requireTester } from "@/server/alpha/guard";
import { readBodyCapped } from "@/server/alpha/body";
import { MusicFeedbackSchema } from "@/music-engine/contract";
import { engineStatus, musicQueue, NO_STORE } from "@/music-engine/server";

/**
 * POST /api/music-engine/jobs/:id/feedback  { consent: true, rating 1–5, heard?, accents? } → { ok }
 *
 * Only for the owner's own finished AI soundtrack, only with the player's consent, and only fixed fields (no
 * free text). Stored without the tester id or the job id: see MusicJobQueue.feedback.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!engineStatus().enabled) return Response.json({ ok: false }, { status: 503, headers: NO_STORE });
  const { id } = await ctx.params;
  if (!/^[a-f0-9]{24}$/u.test(id)) return Response.json({ ok: false }, { status: 404, headers: NO_STORE });
  const text = await readBodyCapped(request, 1_000);
  if (text === null) return Response.json({ error: "too_large" }, { status: 413 });
  let parsed;
  try { parsed = MusicFeedbackSchema.safeParse(JSON.parse(text)); } catch { parsed = null; }
  if (!parsed?.success) return Response.json({ ok: false }, { status: 400, headers: NO_STORE });
  const r = musicQueue().feedback(id, auth.tid, parsed.data);
  if (r === "not_found") return Response.json({ ok: false }, { status: 404, headers: NO_STORE });
  return Response.json({ ok: true, already: r === "already" }, { headers: NO_STORE });
}
