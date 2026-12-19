import "server-only";
import { EnvelopeSchema } from "./envelope";
import { classifyError, createWithFallback, FALLBACK_ON, mentionsFreeTier, ModelRotation, usageOf, type GeminiClient } from "./gemini";
import { GENERATION_SYSTEM_PROMPT, modifyUserMessage, newGameUserMessage, repairUserMessage } from "./prompts";
import { dropNulls, GEMINI_SCHEMA_OPTIONS, toStructuredSchema } from "./structured-schema";
import { InterpreterError, type GameInterpreter, type InterpretRequest, type InterpretResult } from "./types";

const ENVELOPE_JSON_SCHEMA = toStructuredSchema(EnvelopeSchema, GEMINI_SCHEMA_OPTIONS);

export interface GeminiInterpreterConfig {
  /** Ordered free-tier models; the next one is tried if a model is unavailable or out of quota. */
  models: string[];
  thinkingLevel: string | null;
  maxOutputTokens: number;
  timeoutMs: number;
  /** Extra passes over the model list when every model is overloaded/out of quota (default 1). */
  overloadRetryPasses?: number;
  /** Wait before each extra pass (default 4000 ms). */
  overloadRetryDelayMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Observability for the eval/report: which model served, and quota evidence. */
export interface ProviderEvents {
  onFallback?: (from: string, reason: string, freeTierQuota: boolean) => void;
  /** Non-recoverable provider error (e.g. 400 schema rejected). Status only, never content. */
  onError?: (model: string, kind: string, status: number | null) => void;
}

/**
 * Game interpreter on the Gemini Interactions API with JSON-Schema structured
 * output. `store: false`: interactions are not kept for later retrieval.
 */
export class GeminiInterpreter implements GameInterpreter {
  private readonly rotation: ModelRotation;
  constructor(
    private readonly client: GeminiClient,
    private readonly cfg: GeminiInterpreterConfig,
    private readonly events: ProviderEvents = {},
  ) {
    this.rotation = new ModelRotation(cfg.models);
  }

  get model(): string {
    return this.cfg.models[0] ?? "none";
  }

  async interpret(req: InterpretRequest): Promise<InterpretResult> {
    const base = req.mode === "create" ? newGameUserMessage(req.prompt) : modifyUserMessage(req.current, req.request);
    const input = req.repair ? repairUserMessage(base, req.repair.previous, req.repair.problems) : base;
    let lastKind: InterpreterError["kind"] = "model_unavailable";
    let timedOut = false;
    const passes = 1 + (this.cfg.overloadRetryPasses ?? 1);
    for (let pass = 0; pass < passes; pass++) {
      if (pass > 0) {
        if (timedOut) break; // Never repeat a timed-out request in the same operation.
        await sleep(this.cfg.overloadRetryDelayMs ?? 4000);
      }
      const models = pass === 0 ? this.rotation.order() : this.cfg.models;
      for (const model of models) {
      let res;
      try {
        res = await createWithFallback(
          this.client,
          {
            model,
            system_instruction: GENERATION_SYSTEM_PROMPT,
            input,
            response_format: { type: "text", mime_type: "application/json", schema: ENVELOPE_JSON_SCHEMA },
            generation_config: {
              ...(this.cfg.thinkingLevel ? { thinking_level: this.cfg.thinkingLevel } : {}),
              max_output_tokens: this.cfg.maxOutputTokens,
            },
            store: false,
          },
          this.cfg.timeoutMs,
        );
      } catch (e) {
        const kind = classifyError(e);
        // A timed-out model may be overloaded; rotate once to a different model.
        // Never retry the same model after a timeout in this request.
        if (FALLBACK_ON.includes(kind) || (kind === "timeout" && models.length > 1 && !timedOut)) {
          if (kind === "timeout") timedOut = true;
          this.rotation.coolDown(model);
          this.events.onFallback?.(model, kind, mentionsFreeTier(e));
          lastKind = kind === "interactions_unavailable" ? "model_unavailable" : kind;
          continue;
        }
        const status = (e as { status?: unknown })?.status;
        this.events.onError?.(model, kind, typeof status === "number" ? status : null);
        throw new InterpreterError(kind === "interactions_unavailable" ? "model_unavailable" : kind);
      }
      const usage = usageOf(model, res);
      if (res.status === "incomplete" || res.status === "budget_exceeded") throw new InterpreterError("max_tokens", usage);
      if (res.status !== "completed") throw new InterpreterError("api", usage);
      const text = res.output_text ?? "";
      // An empty completed answer to a structured request is treated as the model declining.
      if (!text.trim()) throw new InterpreterError("refusal", usage);
      try {
        const raw = JSON.parse(text) as Record<string, unknown>;
        // The flattened model-facing schema uses nulls for fields of other union branches.
        if (raw && typeof raw === "object" && raw.spec) raw.spec = dropNulls(raw.spec);
        return { raw, usage };
      } catch {
        throw new InterpreterError("invalid_json", usage);
      }
      }
    }
    throw new InterpreterError(lastKind);
  }
}
