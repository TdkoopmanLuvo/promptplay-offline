import { requireTester } from "@/server/alpha/guard";
import { engineStatus, musicQueue, NO_STORE } from "@/music-engine/server";
import { langRoute } from "@/i18n/server";

/** GET /api/music-engine/status → whether AI audio is available here, under which label, and the queue size. */
async function handleGET(request: Request) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const s = engineStatus();
  const queue = s.enabled ? musicQueue().stats() : null;
  return Response.json({ enabled: s.enabled, label: s.label, model: s.modelLabel, workerOnline: s.workerOnline, waiting: queue?.waiting ?? 0, ...(s.reason ? { reason: s.reason } : {}) }, { headers: NO_STORE });
}

export const GET = langRoute(handleGET);
