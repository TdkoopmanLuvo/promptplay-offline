import { z } from "zod";
import { LuvoClient } from "@/ai/luvo/core";
import { OLLAMA_SCHEMA_OPTIONS } from "@/ai/ollama";
import { toStructuredSchema } from "@/ai/structured-schema";
import { explainKeywords, explainMerge, MUSIC_PLAN_PROMPT, MUSIC_PLAN_SCHEMA, songForRequest, type ExplainedPlan } from "@/music/plan";
import { checkPromptSafety } from "@/pipeline/run";
import { checkMusicDescription } from "@/music/description-safety";
import { pipelineDeps } from "@/server/deps";
import { serverConfig } from "@/server/config";
import { requireTester } from "@/server/alpha/guard";
import { aiQueue } from "@/server/alpha/ai-queue";
import { readBodyCapped } from "@/server/alpha/body";
import { langRoute } from "@/i18n/server";

/**
 * POST /api/music-plan { description, variation? } → { ok, source, plan, length, bpm, origins, song, notices }
 *
 * The local AI only picks a bounded plan (style, energy, mood, tempo, form); the browser makes the
 * music. The description first passes the same prompt safety as game ideas. When the AI is off,
 * busy with a game or fails, a keyword plan is returned at once, so making music never waits on it.
 * Nothing from the description is stored or returned. `origins` says per choice whether the AI, a word
 * in the description or a fixed rule decided it, so the page can show that to the maker.
 */
const BodySchema = z.object({ description: z.string().trim().min(1).max(200), variation: z.int().min(0).max(1000).optional() }).strict();

// Per player: at most 10 AI plans per 10 minutes (keyword plans are unlimited: they cost nothing).
const WINDOW_MS = 10 * 60_000;
const recent: Map<string, number[]> = ((globalThis as { __ppMusicPlans?: Map<string, number[]> }).__ppMusicPlans ??= new Map<string, number[]>());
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
  const description = body.description;
  const variation = body.variation ?? 0;
  const t0 = Date.now();
  const reply = (x: ExplainedPlan, source: "ai" | "keywords", note?: string) => {
    console.info(`[promptplay] music-plan ${source} ${Date.now() - t0}ms${note ? ` ${note}` : ""}`);
    // Instrument levels, an exact duration and what we cannot make come from fixed rules (src/music/request.ts).
    const { song, notices } = songForRequest(x, description, variation);
    return Response.json({ ok: true, source, plan: x.plan, length: x.length, bpm: song.music.bpm, origins: x.origins, song, notices, ...(note ? { note } : {}) }, { headers: { "Cache-Control": "no-store" } });
  };
  const blocked = (message = "Deze beschrijving kunnen we niet gebruiken. Beschrijf alleen hoe de muziek moet klinken.", why = "") => {
    console.info(`[promptplay] music-plan blocked ${Date.now() - t0}ms${why ? ` ${why}` : ""}`);
    return Response.json({ ok: false, kind: "blocked", message });
  };

  // Deterministic text checks (links, e-mail, phone, handles, contact requests, …) always apply, also
  // without AI. A platform named as the purpose of the music ("een TikTok-dans") is allowed; anything
  // that looks like an account is not (src/music/description-safety.ts).
  const { findings, checkedText } = checkMusicDescription(description);
  if (findings.length > 0) {
    return findings.every((f) => f.kind === "messaging_platform")
      ? blocked("Zet geen accountnamen of contactgegevens in je idee. Een platform als doel mag wel, bijvoorbeeld: ‘een TikTok-dans’.", "platform_account")
      : blocked();
  }

  const cfg = serverConfig();
  if (cfg.provider !== "ollama" || !aiEnabled()) return reply(explainKeywords(description), "keywords", "ai_off");
  // Never queue behind a game: if the local AI is busy, answer with the keyword plan right away.
  if (aiQueue.state.active > 0 || aiQueue.state.waiting > 0) return reply(explainKeywords(description), "keywords", "ai_busy");
  if (!allowAi(auth.tid)) return reply(explainKeywords(description), "keywords", "ai_limit");

  const abort = new AbortController();
  let release: (() => void) | undefined;
  try {
    release = await aiQueue.acquire(abort.signal);
    const safety = await checkPromptSafety(pipelineDeps(() => {}, auth.tid), checkedText);
    // Safety check could not run: no AI plan, but the keyword plan (which returns no text) still works.
    if (safety.decision.reasons.some((r) => r.code === "CLASSIFIER_UNAVAILABLE")) return reply(explainKeywords(description), "keywords", "safety_unavailable");
    if (safety.decision.decision === "BLOCK" || safety.decision.decision === "REQUIRE_REVIEW") return blocked();
    const o = cfg.ollama;
    // Same model and settings as the classifier, so Ollama keeps one model loaded.
    const client = new LuvoClient({ url: o.url, model: o.classifierModel, timeoutMs: 60_000, maxOutputTokens: 80, numCtx: o.classifierNumCtx ?? o.numCtx, think: o.classifierThink ?? o.think });
    const result = await client.execute({
      system: MUSIC_PLAN_PROMPT, user: JSON.stringify({ description }),
      schema: MUSIC_PLAN_SCHEMA, format: toStructuredSchema(MUSIC_PLAN_SCHEMA, OLLAMA_SCHEMA_OPTIONS), temperature: 0.5,
    });
    return reply(explainMerge(result.data, description), "ai");
  } catch (e) {
    console.info(`[promptplay] music-plan ai_failed ${e instanceof Error ? e.name : "unknown"}`);
    return reply(explainKeywords(description), "keywords", "ai_failed");
  } finally {
    release?.();
  }
}

export const POST = langRoute(handlePOST);
