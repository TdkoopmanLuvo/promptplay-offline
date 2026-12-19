import "server-only";
import { z } from "zod";
import { LuvoClient, LuvoError } from "./core";
import { COMPACT_GAME_PROMPT } from "./compact-prompt";
import { COIN_DESIGN_PROMPT, COIN_DESIGN_SCHEMA, coinCreateRequest, coinCreateEnvelope } from "./coin-create";
import { ARENA_DESIGN_PROMPT, ARENA_DESIGN_SCHEMA, arenaDesignRequest, arenaDesignResult } from "./arena-design";
import { fallingSurvivalSeconds, fallingSurvivalHasShields, fallingSurvivalEnvelope } from "./falling-survival";
import { robotArenaRequest, robotArenaEnvelope } from "./robot-arena";
import { PLAN_PROMPT, PLAN_SCHEMA, compilePlan, mergePlan, planEligible, planFacts } from "./game-plan";
import { speedEditDirection, speedEditEnvelope } from "./speed-edit";
import { EDIT_PLAN_PROMPT, EDIT_PLAN_SCHEMA, editPlanEnvelope } from "./edit-plan";
import { durationEditEnvelope, durationEditSeconds } from "./duration-edit";
import { suggestedGame, suggestedGameEnvelope } from "@/pipeline/suggested-game";
import { pickupAddEdit, pickupAddEnvelope, pickupRateEdit, pickupRateEnvelope } from "@/pipeline/pickup-rate";
import { gameEditEnvelope, gameEditFor } from "@/pipeline/game-edits";
import { EnvelopeSchema } from "../envelope";
import { GENERATION_SYSTEM_PROMPT, newGameUserMessage, modifyUserMessage, repairUserMessage } from "../prompts";
import { OLLAMA_SCHEMA_OPTIONS, localModelId, type OllamaConfig } from "../ollama";
import { toStructuredSchema, dropNulls } from "../structured-schema";
import { InterpreterError, type GameInterpreter, type InterpretRequest, type InterpretResult } from "../types";
import { t } from "@/i18n/lang";

/** Shares only transport. Existing pipeline remains responsible for spec validation,
 * repair, safety classification, policy and engine playtesting. */
export class LuvoGameInterpreter implements GameInterpreter {
  private readonly client: LuvoClient;
  private readonly coinClient: LuvoClient;
  private readonly arenaClient: LuvoClient | null;
  private readonly planClient: LuvoClient | null;
  constructor(private readonly cfg: OllamaConfig, fetchImpl: typeof fetch = fetch, private readonly promptStyle: "full" | "compact" = "full") {
    this.client = new LuvoClient({url:cfg.url,model:cfg.generationModel,timeoutMs:cfg.generationTimeoutMs,maxOutputTokens:6000,numCtx:cfg.numCtx,think:cfg.think,keepAlive:cfg.keepAlive},fetchImpl);
    this.coinClient = new LuvoClient({url:cfg.url,model:cfg.coinDesignModel || cfg.generationModel,timeoutMs:cfg.generationTimeoutMs,maxOutputTokens:128,numCtx:cfg.numCtx,think:cfg.think,keepAlive:cfg.keepAlive},fetchImpl);
    this.arenaClient = cfg.arenaDesignModel ? new LuvoClient({url:cfg.url,model:cfg.arenaDesignModel,timeoutMs:cfg.generationTimeoutMs,maxOutputTokens:128,numCtx:cfg.numCtx,think:cfg.think,keepAlive:cfg.keepAlive},fetchImpl) : null;
    // Same context size and reasoning setting as the classifier, so Ollama keeps one model loaded.
    this.planClient = cfg.planModel ? new LuvoClient({url:cfg.url,model:cfg.planModel,timeoutMs:Math.min(cfg.generationTimeoutMs,120_000),maxOutputTokens:160,numCtx:cfg.planModel === cfg.classifierModel ? (cfg.classifierNumCtx ?? cfg.numCtx) : cfg.numCtx,think:cfg.planModel === cfg.classifierModel ? (cfg.classifierThink ?? cfg.think) : cfg.think,numGpu:cfg.planModel === cfg.classifierModel ? cfg.classifierNumGpu : undefined,keepAlive:cfg.keepAlive},fetchImpl) : null;
  }
  get model() { return localModelId(this.cfg.generationModel); }
  async interpret(req: InterpretRequest): Promise<InterpretResult> {
    const base = req.mode === "create" ? newGameUserMessage(req.prompt) : modifyUserMessage(req.current, req.request);
    const user = req.repair ? repairUserMessage(base,req.repair.previous,req.repair.problems) : base;
    try {
      // A complete, bounded robot arena request uses fixed playable mechanics.
      // Prompt and spec still pass the outer safety policy and playtest.
      const robotRequest = this.promptStyle === "compact" && req.mode === "create" && !req.repair ? robotArenaRequest(req.prompt) : null;
      if (robotRequest) return { raw: robotArenaEnvelope(robotRequest), usage: null };
      const coinRequest = this.promptStyle === "compact" && req.mode === "create" && !req.repair ? coinCreateRequest(req.prompt) : null;
      if (coinRequest && this.arenaClient) {
        const request = arenaDesignRequest("coin", coinRequest.seconds);
        const result = await this.arenaClient.execute({system: ARENA_DESIGN_PROMPT, user: JSON.stringify(request), schema: ARENA_DESIGN_SCHEMA, format: toStructuredSchema(ARENA_DESIGN_SCHEMA, OLLAMA_SCHEMA_OPTIONS)});
        return { raw: coinCreateEnvelope(arenaDesignResult(result.data, request.titleHint), coinRequest), usage: {model:localModelId(this.cfg.arenaDesignModel!),...result.usage,cacheReadTokens:0,cacheWriteTokens:0,thinkingTokens:0} };
      }
      if (coinRequest) {
        const result = await this.coinClient.execute({
          system: COIN_DESIGN_PROMPT, user: JSON.stringify(coinRequest),
          schema: COIN_DESIGN_SCHEMA, format: toStructuredSchema(COIN_DESIGN_SCHEMA, OLLAMA_SCHEMA_OPTIONS),
        });
        return { raw: coinCreateEnvelope(result.data, coinRequest), usage: {model:localModelId(this.cfg.coinDesignModel || this.cfg.generationModel),...result.usage,cacheReadTokens:0,cacheWriteTokens:0,thinkingTokens:0} };
      }
      // A narrow survival request can be built exactly on this small server.
      // The outer pipeline still classifies the prompt and result and playtests it.
      const survivalSeconds = this.promptStyle === "compact" && req.mode === "create" && !req.repair ? fallingSurvivalSeconds(req.prompt) : null;
      if (survivalSeconds !== null && req.mode === "create" && this.arenaClient) {
        const request = arenaDesignRequest("falling_survival", survivalSeconds);
        const result = await this.arenaClient.execute({system: ARENA_DESIGN_PROMPT, user: JSON.stringify(request), schema: ARENA_DESIGN_SCHEMA, format: toStructuredSchema(ARENA_DESIGN_SCHEMA, OLLAMA_SCHEMA_OPTIONS)});
        return { raw: fallingSurvivalEnvelope(survivalSeconds, fallingSurvivalHasShields(req.prompt), arenaDesignResult(result.data, request.titleHint)), usage: {model:localModelId(this.cfg.arenaDesignModel!),...result.usage,cacheReadTokens:0,cacheWriteTokens:0,thinkingTokens:0} };
      }
      if (survivalSeconds !== null) return { raw: fallingSurvivalEnvelope(survivalSeconds, req.mode === "create" && fallingSurvivalHasShields(req.prompt)), usage: null };
      // PromptPlay's own suggested games are built exactly; all outer checks still run.
      const suggested = this.promptStyle === "compact" && req.mode === "create" && !req.repair ? suggestedGame(req.prompt) : null;
      if (suggested && this.arenaClient) {
        const request = arenaDesignRequest("coin", suggested.seconds);
        const result = await this.arenaClient.execute({system: ARENA_DESIGN_PROMPT, user: JSON.stringify(request), schema: ARENA_DESIGN_SCHEMA, format: toStructuredSchema(ARENA_DESIGN_SCHEMA, OLLAMA_SCHEMA_OPTIONS)});
        return { raw: suggestedGameEnvelope(suggested, arenaDesignResult(result.data, request.titleHint)), usage: {model:localModelId(this.cfg.arenaDesignModel!),...result.usage,cacheReadTokens:0,cacheWriteTokens:0,thinkingTokens:0} };
      }
      if (suggested) return { raw: suggestedGameEnvelope(suggested), usage: null };
      // Any other new game: the model fills a small bounded plan, code builds the spec (game-plan.ts).
      // A repair (the playtest asked for a fairer game) builds the same idea with calmer numbers.
      if (this.planClient && this.promptStyle === "compact" && req.mode === "create" && planEligible(req.prompt)) {
        const facts = planFacts(req.prompt);
        const result = await this.planClient.execute({
          system: PLAN_PROMPT, user: JSON.stringify({ idea: req.prompt }),
          schema: PLAN_SCHEMA, format: toStructuredSchema(PLAN_SCHEMA, OLLAMA_SCHEMA_OPTIONS), temperature: 0.6,
        });
        return { raw: compilePlan(mergePlan(result.data, facts), facts, { safe: Boolean(req.repair) }), usage: {model:localModelId(this.cfg.planModel!),...result.usage,cacheReadTokens:0,cacheWriteTokens:0,thinkingTokens:0} };
      }
      // Exact game changes from playtest feedback (moving coins, red coins, rivals, more enemies): code, no model.
      const gameEdit = req.mode === "modify" && !req.repair ? gameEditFor(req.request) : null;
      const gameEdited = gameEdit && req.mode === "modify" ? gameEditEnvelope(req.current, gameEdit, req.request) : null;
      if (gameEdited) return { raw: gameEdited, usage: null };
      const direction = req.mode === "modify" ? speedEditDirection(req.request) : null;
      if (this.promptStyle === "compact" && req.mode === "modify" && !req.repair && direction) {
        const before = req.current.players.moveSpeed;
        const moveSpeed = direction === "faster" ? Math.min(8, before + 2) : Math.max(2, before - 2);
        const summary = moveSpeed === before
          ? (direction === "faster" ? t("De speler heeft al de hoogste snelheid.", "The player already has the highest speed.") : t("De speler heeft al de laagste snelheid.", "The player already has the lowest speed."))
          : direction === "faster" ? t(`Snelheid verhoogd van ${before} naar ${moveSpeed}.`, `Speed raised from ${before} to ${moveSpeed}.`) : t(`Snelheid verlaagd van ${before} naar ${moveSpeed}.`, `Speed lowered from ${before} to ${moveSpeed}.`);
        // Exact, bounded edits need no generative inference. The outer pipeline still
        // performs prompt/output classification, policy, schema and engine checks.
        return { raw: speedEditEnvelope(req.current, { moveSpeed, summary }, direction), usage: null };
      }
      const seconds = this.promptStyle === "compact" && req.mode === "modify" && !req.repair ? durationEditSeconds(req.request) : null;
      const durationEdit = seconds === null || req.mode !== "modify" ? null : durationEditEnvelope(req.current, seconds);
      // Same contract as the speed edit: bounded, no generation, all outer checks still run.
      if (durationEdit) return { raw: durationEdit, usage: null };
      const rate = this.promptStyle === "compact" && req.mode === "modify" && !req.repair ? pickupRateEdit(req.request) : null;
      const rateEdit = rate && req.mode === "modify" ? pickupRateEnvelope(req.current, rate) : null;
      if (rateEdit) return { raw: rateEdit, usage: null };
      const adds = this.promptStyle === "compact" && req.mode === "modify" && !req.repair ? pickupAddEdit(req.request) : null;
      const addEdit = adds && req.mode === "modify" ? pickupAddEnvelope(req.current, adds) : null;
      if (addEdit) return { raw: addEdit, usage: null };
      // Any other change in the maker's words: the small model picks ONE bounded change from a fixed list
      // and code makes it (edit-plan.ts). Only when it picks none does the whole-game rewrite below run.
      if (this.planClient && this.promptStyle === "compact" && req.mode === "modify" && !req.repair) {
        const picked = await this.planClient.execute({
          system: EDIT_PLAN_PROMPT, user: JSON.stringify({ request: req.request }),
          schema: EDIT_PLAN_SCHEMA, format: toStructuredSchema(EDIT_PLAN_SCHEMA, OLLAMA_SCHEMA_OPTIONS), temperature: 0,
        }).catch((e: unknown) => { if (!(e instanceof LuvoError) || e.kind === "timeout" || e.kind === "http_error") throw e; return null; });
        const envelope = picked ? editPlanEnvelope(req.current, picked.data, req.request) : null;
        // The pick only (never the request text), so a demo or test can see what the model chose.
        console.info(`[promptplay] edit-plan ${picked ? picked.data.change : "no_answer"}${envelope ? (envelope.changedPaths.length ? "" : " unchanged") : " → rewrite"}`);
        if (envelope && picked) return { raw: envelope, usage: {model:localModelId(this.cfg.planModel!),...picked.usage,cacheReadTokens:0,cacheWriteTokens:0,thinkingTokens:0} };
      }
      const result = await this.client.execute({system:this.promptStyle === "compact" ? COMPACT_GAME_PROMPT : GENERATION_SYSTEM_PROMPT,user,schema:z.unknown(),format:toStructuredSchema(EnvelopeSchema,OLLAMA_SCHEMA_OPTIONS)});
      const raw = result.data as Record<string,unknown>;
      if (raw && typeof raw === "object" && raw.spec) raw.spec = dropNulls(raw.spec);
      return {raw,usage:{model:this.model,...result.usage,cacheReadTokens:0,cacheWriteTokens:0,thinkingTokens:0}};
    } catch(e) {
      if (e instanceof LuvoError) throw new InterpreterError(e.kind === "timeout" ? "timeout" : e.kind === "http_error" ? "model_unavailable" : "invalid_json");
      throw e;
    }
  }
}
