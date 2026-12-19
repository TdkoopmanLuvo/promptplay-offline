import { alphaConfig } from "@/server/alpha/config";
import { alphaStore } from "@/server/alpha/store";
import { serverConfig } from "@/server/config";
import { isOffline } from "@/offline";

export const dynamic = "force-dynamic";

/** The optional AI check is separate: group games must stay available if Ollama is down. */
async function aiStatus(): Promise<"ready" | "unavailable" | "paused"> {
  if (["false", "0", "off", "no"].includes((process.env.PROMPTPLAY_AI_ENABLED ?? "true").toLowerCase())) return "paused";
  const cfg = serverConfig();
  if (cfg.provider !== "ollama") return "unavailable";
  try {
    const endpoint = new URL(cfg.ollama.url);
    if (endpoint.protocol !== "http:" || !["127.0.0.1","localhost","[::1]"].includes(endpoint.hostname)
      || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !["","/"].includes(endpoint.pathname)) return "unavailable";
    const res = await fetch(new URL("/api/tags",endpoint).toString(), {signal:AbortSignal.timeout(2000),redirect:"error",cache:"no-store"});
    if (!res.ok) return "unavailable";
    const data: unknown = await res.json();
    if (!data || typeof data !== "object" || !("models" in data) || !Array.isArray(data.models)) return "unavailable";
    const names = new Set(data.models.flatMap((m: unknown) =>
      m && typeof m === "object" && "name" in m && typeof m.name === "string" ? [m.name] : []));
    const required = [cfg.ollama.generationModel,cfg.ollama.classifierModel,cfg.ollama.coinDesignModel,cfg.ollama.arenaDesignModel].filter((name):name is string => !!name);
    return required.every(name => names.has(name)) ? "ready" : "unavailable";
  } catch { return "unavailable"; }
}

/** No secrets or model names in the public readiness response. */
export async function GET(request?: Request): Promise<Response> {
  try {
    const cfg = alphaConfig();
    if (cfg.gateEnabled && !cfg.configured) throw new Error("access not configured");
    if (process.env.PROMPTPLAY_PUBLIC_ACCESS === "true" && (process.env.PROMPTPLAY_AUDIT_HASH_KEY || process.env.PROMPTPLAY_INVITE_PEPPER || "").length < 32) throw new Error("public limits not configured");
    alphaStore().probe();
    const checkAi = request && new URL(request.url).searchParams.get("ai") === "1";
    const offline = isOffline() ? { offline: true } : {};
    return Response.json(checkAi ? { ok:true, ai:await aiStatus(), ...offline } : {ok:true, ...offline}, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
