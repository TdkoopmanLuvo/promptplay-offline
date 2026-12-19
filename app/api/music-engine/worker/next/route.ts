import { engineStatus, musicQueue, NO_STORE, workerAuthorized } from "@/music-engine/server";
import { ENGINE_PROTOCOL } from "@/music-engine/contract";

/**
 * POST /api/music-engine/worker/next (Authorization: Bearer <worker token>)
 * → 204 when there is no work, or { protocol, id, input, hasSource } for one leased job.
 * Workers only connect out to this URL; they never receive incoming connections.
 */
export async function POST(request: Request) {
  if (!workerAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  if (!engineStatus().enabled) return new Response(null, { status: 204, headers: NO_STORE });
  const lease = musicQueue().lease();
  if (!lease) return new Response(null, { status: 204, headers: NO_STORE });
  return Response.json({ protocol: ENGINE_PROTOCOL, id: lease.job.id, input: lease.job.input, hasSource: Boolean(lease.source) }, { headers: NO_STORE });
}
