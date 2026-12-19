import { devMetrics } from "@/pipeline/dev-metrics";
import { modelInfo, providerLog } from "@/server/deps";

/** Development-only aggregate metrics (no prompts, no identifiers). */
export async function GET(): Promise<Response> {
  if (process.env.NODE_ENV !== "development") return new Response("Not found", { status: 404 });
  return Response.json({ models: modelInfo(), modelFallbacks: providerLog.fallbacks, ...devMetrics.snapshot() });
}
