import { z } from "zod";
import { LuvoClient } from "@/ai/luvo/core";
import { OLLAMA_SCHEMA_OPTIONS } from "@/ai/ollama";
import { toStructuredSchema } from "@/ai/structured-schema";
import { EDIT_CHOICES, EDIT_PARTS, EDIT_PROMPT, namedScope, opsFromChoice, parseEdit } from "@/music/request";
import { checkPromptSafety } from "@/pipeline/run";
import { checkMusicDescription } from "@/music/description-safety";
import { pipelineDeps } from "@/server/deps";
import { serverConfig } from "@/server/config";
import { requireTester } from "@/server/alpha/guard";
import { aiQueue } from "@/server/alpha/ai-queue";
import { readBodyCapped } from "@/server/alpha/body";
import { langRoute } from "@/i18n/server";

/**
 * POST /api/music-edit { instruction } → { ok, source, ops, notices, question }
 *
 * A targeted change to a song, in words ("maak het rustiger", "meer bas"). The page reads most edits
 * itself with fixed rules (src/music/request.ts) and only calls this when the rules found nothing. Then
 * the rules run again here and, if they still find nothing, the local AI picks ONE change and ONE part
 * from a fixed list; the page applies it. The song itself is never sent: only the instruction, which is
 * checked like a music description and not stored.
 */
const BodySchema = z.object({ instruction: z.string().trim().min(1).max(200) }).strict();
const EDIT_SCHEMA = z.object({ change: z.enum(EDIT_CHOICES), part: z.enum(EDIT_PARTS) }).strict();

// Per player: at most 10 AI edits per 10 minutes (rule edits cost nothing and never reach the server).
const WINDOW_MS = 10 * 60_000;
const recent: Map<string, number[]> = ((globalThis as { __ppMusicEdits?: Map<string, number[]> }).__ppMusicEdits ??= new Map<string, number[]>());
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
  const t0 = Date.now();
  const reply = (source: "rules" | "ai" | "none", parsed: ReturnType<typeof parseEdit>, note?: string) => {
    console.info(`[promptplay] music-edit ${source} ${Date.now() - t0}ms${note ? ` ${note}` : ""}`);
    return Response.json({ ok: true, source, ops: parsed.ops, notices: parsed.notices, question: parsed.question, ...(note ? { note } : {}) }, { headers: { "Cache-Control": "no-store" } });
  };

  const { findings, checkedText } = checkMusicDescription(body.instruction);
  if (findings.length > 0) return Response.json({ ok: false, kind: "blocked", message: "Deze opdracht kunnen we niet gebruiken. Beschrijf alleen hoe de muziek moet veranderen." });

  const rules = parseEdit(body.instruction);
  if (rules.ops.length || rules.question || rules.notices.length) return reply("rules", rules);

  const cfg = serverConfig();
  if (cfg.provider !== "ollama" || !aiEnabled()) return reply("none", rules, "ai_off");
  if (aiQueue.state.active > 0 || aiQueue.state.waiting > 0) return reply("none", rules, "ai_busy");
  if (!allowAi(auth.tid)) return reply("none", rules, "ai_limit");

  const abort = new AbortController();
  let release: (() => void) | undefined;
  try {
    release = await aiQueue.acquire(abort.signal);
    const safety = await checkPromptSafety(pipelineDeps(() => {}, auth.tid), checkedText);
    if (safety.decision.reasons.some((r) => r.code === "CLASSIFIER_UNAVAILABLE")) return reply("none", rules, "safety_unavailable");
    if (safety.decision.decision === "BLOCK" || safety.decision.decision === "REQUIRE_REVIEW") {
      return Response.json({ ok: false, kind: "blocked", message: "Deze opdracht kunnen we niet gebruiken. Beschrijf alleen hoe de muziek moet veranderen." });
    }
    const o = cfg.ollama;
    // Same model and settings as the music plan and the classifier, so Ollama keeps one model loaded.
    const client = new LuvoClient({ url: o.url, model: o.classifierModel, timeoutMs: 30_000, maxOutputTokens: 40, numCtx: o.classifierNumCtx ?? o.numCtx, think: o.classifierThink ?? o.think });
    const result = await client.execute({
      system: EDIT_PROMPT, user: JSON.stringify({ request: body.instruction }),
      schema: EDIT_SCHEMA, format: toStructuredSchema(EDIT_SCHEMA, OLLAMA_SCHEMA_OPTIONS), temperature: 0.2,
    });
    // Checked again here: only a pick from the fixed list becomes operations.
    const picked = EDIT_SCHEMA.parse(result.data);
    // The words decide the part: a small model often names a part the maker never mentioned.
    const named = namedScope(body.instruction);
    const pick = { ...picked, part: named ?? "whole" } as typeof picked;
    // An instrument level for a named part changes only that part (partLevel), like the rules do.
    const ops = opsFromChoice(pick.change, pick.part);
    return reply(ops.length ? "ai" : "none", { ops, notices: [], question: null }, ops.length ? `${pick.change}/${pick.part}` : "unclear");
  } catch (e) {
    console.info(`[promptplay] music-edit ai_failed ${e instanceof Error ? e.name : "unknown"}`);
    return reply("none", rules, "ai_failed");
  } finally {
    release?.();
  }
}

export const POST = langRoute(handlePOST);
