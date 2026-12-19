import { requireTester } from "@/server/alpha/guard";
import { engineStatus, musicQueue, NO_STORE } from "@/music-engine/server";

/** GET /api/music-engine/jobs/:id → { state, position, seconds?, timings?, device?, error? } (owner only). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!/^[a-f0-9]{24}$/u.test(id)) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  const queue = musicQueue();
  const job = queue.get(id, auth.tid);
  if (!job) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  const s = engineStatus();
  return Response.json({
    state: job.state,
    kind: job.input.kind,
    position: queue.position(id),
    workerOnline: s.workerOnline,
    label: s.label,
    seconds: job.input.spec.seconds,
    ...(job.input.kind === "repaint" ? { start: job.input.start, end: job.input.end } : {}),
    ...(job.report ? { device: job.report.device, model: job.report.model, timings: job.report.timings } : {}),
    ...(job.report?.pack ? { pack: job.report.pack } : {}),
    ...(job.error ? { error: job.error } : {}),
  }, { headers: NO_STORE });
}
