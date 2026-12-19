import { z } from "zod";
import { LuvoClient } from "@/ai/luvo/core";
import { OLLAMA_SCHEMA_OPTIONS } from "@/ai/ollama";
import { toStructuredSchema } from "@/ai/structured-schema";
import { DJ_PLAN_PROMPT, DJ_PLAN_SCHEMA, djNotices, djPlanFromWords, mergeDjPlan, type DjOrigins, type DjPlan } from "@/music/dj";
import { checkPromptSafety } from "@/pipeline/run";
import { checkMusicDescription } from "@/music/description-safety";
import { pipelineDeps } from "@/server/deps";
import { serverConfig } from "@/server/config";
import { requireTester } from "@/server/alpha/guard";
import { aiQueue } from "@/server/alpha/ai-queue";
import { readBodyCapped } from "@/server/alpha/body";
import { langRoute } from "@/i18n/server";

/**
 * POST /api/dj-plan { idea } → { ok, source, plan, origins, notices }
 *
 * The AI-DJ's plan for a mix: style, mood, energy at the start and the end, and the kind of transition,
 * picked by the local AI from fixed lists; words in the idea always win. Only the idea is sent: the
 * songs (including the maker's own saved songs) are chosen in the browser and never reach the server.
 * Nothing is stored; the idea is not returned.
 */
const BodySchema = z.object({ idea: z.string().trim().min(1).max(240) }).strict();

const WINDOW_MS = 10 * 60_000;
const recent: Map<string, number[]> = ((globalThis as { __ppDjPlans?: Map<string, number[]> }).__ppDjPlans ??= new Map<string, number[]>());
function allowAi(tid: string, now = Date.now()): boolean {
  const list = (recent.get(tid) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= 10) { recent.set(tid, list); return false; }
  list.push(now);
  recent.set(tid, list);
  if (recent.size > 5000) recent.clear();
  return true;
}
const aiEnabled = () => !["false", "0", "off", "no"].includes((process.env.PROMPTPLAY_AI_ENABLED ?? "true").toLowerCase());

async function handlePOST(request: Request) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const text = await readBodyCapped(request, 2_000);
  if (text === null) return Response.json({ error: "too_large" }, { status: 413 });
  let body: z.infer<typeof BodySchema>;
  try { body = BodySchema.parse(JSON.parse(text)); } catch { return Response.json({ error: "invalid_request" }, { status: 400 }); }
  const idea = body.idea;
  const t0 = Date.now();
  const reply = (x: { plan: DjPlan; origins: DjOrigins }, source: "ai" | "keywords", note?: string) => {
    console.info(`[promptplay] dj-plan ${source} ${Date.now() - t0}ms${note ? ` ${note}` : ""}`);
    return Response.json({ ok: true, source, plan: x.plan, origins: x.origins, notices: djNotices(idea), ...(note ? { note } : {}) }, { headers: { "Cache-Control": "no-store" } });
  };
  const { findings, checkedText } = checkMusicDescription(idea);
  if (findings.length > 0) return Response.json({ ok: false, kind: "blocked", message: "Dit idee kunnen we niet gebruiken. Beschrijf alleen hoe de mix moet klinken, zonder namen, links of contactgegevens." });

  const cfg = serverConfig();
  if (cfg.provider !== "ollama" || !aiEnabled()) return reply(djPlanFromWords(idea), "keywords", "ai_off");
  if (aiQueue.state.active > 0 || aiQueue.state.waiting > 0) return reply(djPlanFromWords(idea), "keywords", "ai_busy");
  if (!allowAi(auth.tid)) return reply(djPlanFromWords(idea), "keywords", "ai_limit");

  const abort = new AbortController();
  let release: (() => void) | undefined;
  try {
    release = await aiQueue.acquire(abort.signal);
    const safety = await checkPromptSafety(pipelineDeps(() => {}, auth.tid), checkedText);
    if (safety.decision.reasons.some((r) => r.code === "CLASSIFIER_UNAVAILABLE")) return reply(djPlanFromWords(idea), "keywords", "safety_unavailable");
    if (safety.decision.decision === "BLOCK" || safety.decision.decision === "REQUIRE_REVIEW") {
      return Response.json({ ok: false, kind: "blocked", message: "Dit idee kunnen we niet gebruiken. Beschrijf alleen hoe de mix moet klinken." });
    }
    const o = cfg.ollama;
    const client = new LuvoClient({ url: o.url, model: o.classifierModel, timeoutMs: 60_000, maxOutputTokens: 80, numCtx: o.classifierNumCtx ?? o.numCtx, think: o.classifierThink ?? o.think });
    const result = await client.execute({
      system: DJ_PLAN_PROMPT, user: JSON.stringify({ idea }),
      schema: DJ_PLAN_SCHEMA, format: toStructuredSchema(DJ_PLAN_SCHEMA, OLLAMA_SCHEMA_OPTIONS), temperature: 0.3,
    });
    return reply(mergeDjPlan(DJ_PLAN_SCHEMA.parse(result.data), idea), "ai");
  } catch (e) {
    console.info(`[promptplay] dj-plan ai_failed ${e instanceof Error ? e.name : "unknown"}`);
    return reply(djPlanFromWords(idea), "keywords", "ai_failed");
  } finally {
    release?.();
  }
}

export const POST = langRoute(handlePOST);
