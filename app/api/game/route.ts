import { z } from "zod";
import { gameReferencesFor } from "@/ui/game-choice";
import { devMetrics } from "@/pipeline/dev-metrics";
import { createGame, modifyGame, PROMPT_LIMITS, type PipelineResult } from "@/pipeline/run";
import { MESSAGES } from "@/pipeline/messages";
import { pipelineDeps } from "@/server/deps";
import { serverConfig } from "@/server/config";
import { alphaConfig } from "@/server/alpha/config";
import { requireTester, youthCloudAiBlocked } from "@/server/alpha/guard";
import { usageLimiter, type DenyReason } from "@/server/alpha/limits";
import { aiQueue, QueueFull } from "@/server/alpha/ai-queue";
import { readBodyCapped } from "@/server/alpha/body";
import { worstCaseRequestUsd } from "@/server/alpha/spend";
import { requestLang, withLang } from "@/i18n/server";
import { t } from "@/i18n/lang";

const MAX_BODY_BYTES = 32_000;

const BodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), prompt: z.string().max(PROMPT_LIMITS.create * 2) }),
  z.object({ action: z.literal("modify"), spec: z.unknown(), request: z.string().max(PROMPT_LIMITS.modify * 2) }),
]);

/** Worst-case cost reserved per request, from the live AI configuration. */
function reservationUsd(): number {
  const c = serverConfig();
  // Local models cost nothing, so nothing is reserved against the daily budget.
  if (c.provider === "ollama") return 0;
  return worstCaseRequestUsd({ generationModels: c.generation.models, classifierModels: c.classifier.models, maxRepairs: c.maxRepairs, maxOutputTokens: c.generation.maxOutputTokens });
}

const DENY_KIND: Record<DenyReason, string> = {
  paused: "ai_paused",
  unavailable: "ai_unavailable",
  tester_concurrent: "rate_limited",
  tester_window: "rate_limited",
  tester_day: "rate_limited",
  global_concurrent: "rate_limited",
  global_day: "rate_limited",
  budget: "rate_limited",
};

const NDJSON = { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" };

/** What the browser receives. Internal stats only in development. */
function publicResult(r: PipelineResult) {
  const dev = process.env.NODE_ENV === "development";
  if (r.ok) {
    const { stats, ...rest } = r;
    return dev ? { ...rest, stats } : rest;
  }
  const { stats, ...rest } = r;
  const hint =
    dev && r.kind === "safety_unavailable" && !serverConfig().apiKey
      ? "Developer: GEMINI_API_KEY is not set in .env.local."
      : undefined;
  return { ...rest, ...(dev ? { stats } : {}), ...(hint ? { devHint: hint } : {}) };
}

/**
 * POST /api/game — streams newline-delimited JSON:
 * { type: "progress", stage, attempt } … then one { type: "result", result }.
 * Progress events are emitted when a stage actually starts.
 */
export async function POST(request: Request): Promise<Response> {
  // Every message of this request (and of the stream it starts) is in the tester's language.
  return withLang(requestLang(request), () => handle(request));
}

async function handle(request: Request): Promise<Response> {
  // Private alpha: the session is verified here too, not only in proxy.ts.
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  // Size is checked before and while reading, so an oversized body is never buffered.
  const text = await readBodyCapped(request, MAX_BODY_BYTES);
  if (text === null) return Response.json({ error: "too_large" }, { status: 413 });
  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(JSON.parse(text));
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  // Jeugdmodus: a pupil under 18 never reaches a cloud AI provider whose terms forbid minors.
  if (youthCloudAiBlocked(auth.tid, serverConfig().provider)) {
    const result = { ok: false, kind: "ai_paused", message: t("Voor leerlingen onder 18 werkt de gamebouwer alleen met de eigen PromptPlay-AI, en die staat nu niet aan. Je kunt de voorbeeldgames en muziek wel gebruiken. Je game en tekst zijn veilig.", "For pupils under 18 the game builder only works with PromptPlay's own AI, which is not switched on right now. You can still use the example games and music. Your game and text are safe.") };
    return new Response(`${JSON.stringify({ type: "result", result })}\n`, { headers: NDJSON });
  }

  // Existing titles are routed before inference. Auth/body checks above still apply.
  const requestText = body.action === "create" ? body.prompt : body.request;
  const references = gameReferencesFor(requestText);
  if (references.length > 0) {
    const names = references.map(game => game.title).join(", ");
    const result = { ok: false, kind: "existing_game", message: t(`Je verzoek noemt ${names}. Gebruik de officiële website die PromptPlay toont, of beschrijf je eigen regels voor een eigen kleine 2D-arenagame. PromptPlay biedt de bestaande game niet aan.`, `Your request mentions ${names}. Use the official website PromptPlay shows, or describe your own rules for an original small 2D arena game. PromptPlay does not offer the existing game.`) };
    return new Response(`${JSON.stringify({ type: "result", result })}\n`, { headers: NDJSON });
  }

  // Local inference uses one CPU slot. Extra requests wait in a bounded FIFO.
  const localQueue = serverConfig().provider === "ollama" ? aiQueue : null;
  const encoder = new TextEncoder();
  const queueAbort = new AbortController();
  let disconnected = false;
  let waitHeartbeat: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => {
        if (disconnected) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`));
        } catch {
          disconnected = true;
          queueAbort.abort();
        }
      };
      const finish = (result: unknown) => {
        send({ type: "result", result });
        if (!disconnected) controller.close();
      };
      let releaseQueue: (() => void) | undefined;
      try {
        if (localQueue) {
          // While waiting, `attempt` carries the place in the line (1 = next), resent as a heartbeat.
          let place = 1;
          if (localQueue.state.active > 0 || localQueue.state.waiting > 0) {
            send({ type: "progress", stage: "waiting", attempt: place });
            waitHeartbeat = setInterval(() => send({ type: "progress", stage: "waiting", attempt: place }), 20_000);
          }
          let sent = localQueue.state.active > 0 || localQueue.state.waiting > 0 ? place : 0;
          releaseQueue = await localQueue.acquire(queueAbort.signal, (position) => {
            place = position;
            if (position !== sent) { sent = position; send({ type: "progress", stage: "waiting", attempt: place }); }
          });
        }
      } catch (error) {
        if (!disconnected) {
          finish({
            ok: false,
            kind: "ai_busy",
            message: error instanceof QueueFull
              ? t("De wachtrij van de lokale AI is vol. Laat deze pagina open, dan probeert PromptPlay het zelf opnieuw.", "The local AI queue is full. Keep this page open and PromptPlay will try again by itself.")
              : t("Het wachten op de lokale AI duurde te lang. Laat deze pagina open, dan probeert PromptPlay het zelf opnieuw.", "Waiting for the local AI took too long. Keep this page open and PromptPlay will try again by itself."),
          });
        }
        return;
      } finally {
        clearInterval(waitHeartbeat);
        waitHeartbeat = undefined;
      }
      try {
        if (disconnected) return;
        // Check the kill switch and usage budgets once this request can actually start.
        const limited = (alphaConfig().gateEnabled || process.env.PROMPTPLAY_PUBLIC_ACCESS === "true")
          ? usageLimiter(reservationUsd).acquire(auth.tid) : null;
        if (limited && !limited.ok) {
          console.info(`[promptplay] ${body.action} denied:${limited.reason}`);
          finish({ ok: false, kind: DENY_KIND[limited.reason], message: limited.message });
          return;
        }
        const lease = limited?.lease;
        let result: PipelineResult;
        try {
          const deps = pipelineDeps((stage, attempt) => send({ type: "progress", stage, attempt }), auth.tid);
          result = body.action === "create" ? await createGame(deps, body.prompt) : await modifyGame(deps, body.spec, body.request);
          lease?.finish({ mode: result.stats.mode, outcome: result.stats.outcome, latencyMs: result.stats.latencyMs, repairs: result.stats.repairs, usage: result.stats.usage });
        } catch (e) {
          console.error("[promptplay] pipeline crashed", e instanceof Error ? e.name : "unknown");
          const stats = { mode: body.action, outcome: "ai_unavailable", latencyMs: 0, aiCalls: 0, classifierCalls: 0, repairs: 0, repairReasons: [], usage: [], decisions: [] };
          result = { ok: false, kind: "ai_unavailable", message: MESSAGES.ai_unavailable, stats };
        } finally {
          lease?.release();
        }
        devMetrics.record(result.stats);
        console.info(`[promptplay] ${result.stats.mode} ${result.stats.outcome} ${result.stats.latencyMs}ms ai=${result.stats.aiCalls} repairs=${result.stats.repairs}`);
        finish(publicResult(result));
      } finally {
        releaseQueue?.();
      }
    },
    cancel() {
      disconnected = true;
      queueAbort.abort();
      clearInterval(waitHeartbeat);
      // An active inference finishes and accounts for usage before its slot is released.
    },
  });
  return new Response(stream, { headers: NDJSON });
}
