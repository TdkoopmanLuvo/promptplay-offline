import { musicQueue, NO_STORE, workerAuthorized } from "@/music-engine/server";

/** GET /api/music-engine/worker/jobs/:id/source → the source WAV of a leased repaint job (workers only). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!workerAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  const { id } = await ctx.params;
  if (!/^[a-f0-9]{24}$/u.test(id)) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  const wav = musicQueue().leasedSource(id);
  if (!wav) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  return new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav", ...NO_STORE } });
}
