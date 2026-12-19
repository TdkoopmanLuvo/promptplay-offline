import { WorkerReportSchema } from "@/music-engine/contract";
import { musicQueue, NO_STORE, workerAuthorized } from "@/music-engine/server";
import { DEFAULT_QUEUE } from "@/music-engine/jobs";

/**
 * POST /api/music-engine/worker/jobs/:id/result (workers only)
 * Body: the WAV (16-bit PCM), in order in ?part=0..n-1&parts=n pieces of ≤ 8 MB (the Next.js proxy caps request
 * bodies at 10 MB). Header X-Music-Report: JSON WorkerReport (backend, model, device, timings, memory).
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!workerAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  const { id } = await ctx.params;
  if (!/^[a-f0-9]{24}$/u.test(id)) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  let report;
  try { report = WorkerReportSchema.parse(JSON.parse(request.headers.get("x-music-report") ?? "")); } catch { return Response.json({ error: "bad_report" }, { status: 400, headers: NO_STORE }); }
  const declared = Number(request.headers.get("content-length"));
  const url = new URL(request.url);
  const part = Number(url.searchParams.get("part") ?? 0), parts = Number(url.searchParams.get("parts") ?? 1);
  if (!Number.isInteger(part) || !Number.isInteger(parts)) return Response.json({ error: "bad_request" }, { status: 400, headers: NO_STORE });
  if (Number.isFinite(declared) && declared > Math.min(DEFAULT_QUEUE.maxAudioBytes, 8 * 1024 * 1024)) return Response.json({ error: "too_large" }, { status: 413, headers: NO_STORE });
  const wav = Buffer.from(await request.arrayBuffer());
  const r = musicQueue().addPart(id, part, parts, wav, report);
  if (r === "more") return Response.json({ result: r }, { headers: NO_STORE });
  console.info(`[promptplay] music-engine result ${r} ${report.backend} ${report.device} ${Math.round(report.timings.total ?? 0)}s`);
  return Response.json({ result: r }, { status: r === "ok" ? 200 : r === "unknown" ? 404 : 422, headers: NO_STORE });
}
