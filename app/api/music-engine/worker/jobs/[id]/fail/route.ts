import { z } from "zod";
import { musicQueue, NO_STORE, workerAuthorized } from "@/music-engine/server";

/** POST /api/music-engine/worker/jobs/:id/fail { error } (workers only): the worker could not make this job. */
const Body = z.object({ error: z.string().regex(/^[a-z_]{1,40}$/u) }).strict();

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!workerAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  const { id } = await ctx.params;
  let body;
  try { body = Body.parse(JSON.parse(await request.text())); } catch { return Response.json({ error: "bad_request" }, { status: 400, headers: NO_STORE }); }
  return Response.json({ ok: musicQueue().fail(id, body.error) }, { headers: NO_STORE });
}
