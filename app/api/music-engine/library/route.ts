import { requireTester } from "@/server/alpha/guard";
import { engineStatus, NO_STORE } from "@/music-engine/server";
import { libraryEntries } from "@/music-engine/library";
import { langRoute } from "@/i18n/server";

/**
 * GET /api/music-engine/library → { entries: [{ id, label, music, pack }], label }
 * The ready-made AI soundtracks (no waiting, no worker needed). Empty when the engine is off.
 */
async function handleGET(request: Request) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const status = engineStatus();
  const entries = libraryEntries().map((e) => ({
    id: e.id,
    label: e.label,
    music: e.music,
    format: e.format,
    pack: { layerFrames: e.pack.layerFrames, rate: e.pack.rate, bpm: e.pack.bpm, bars: e.pack.bars, method: e.pack.method, ...(e.pack.accents ? { accents: e.pack.accents } : {}) },
  }));
  return Response.json({ entries, label: status.label, model: status.modelLabel }, { headers: NO_STORE });
}

export const GET = langRoute(handleGET);
