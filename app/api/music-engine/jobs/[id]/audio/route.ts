import { requireTester } from "@/server/alpha/guard";
import { musicQueue, NO_STORE } from "@/music-engine/server";

/** GET /api/music-engine/jobs/:id/audio → the WAV of a finished job (owner only, private, kept for 2 hours). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!/^[a-f0-9]{24}$/u.test(id)) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  const wav = musicQueue().audio(id, auth.tid);
  if (!wav) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  return new Response(new Uint8Array(wav), {
    headers: { "Content-Type": "audio/wav", "Content-Length": String(wav.byteLength), "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Disposition": `inline; filename="promptplay-ai-proef-${id.slice(0, 6)}.wav"` },
  });
}
