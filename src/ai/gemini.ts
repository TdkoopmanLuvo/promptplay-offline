import "server-only";
import type { GoogleGenAI } from "@google/genai";
import type { TokenUsage } from "./types";

/**
 * Minimal structural view of the Google GenAI SDK's Interactions API
 * (`@google/genai`, `ai.interactions.create`). Keeping it structural lets the
 * provider code be tested with a fake client.
 */
export interface GeminiInteraction {
  status: string;
  output_text?: string;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_cached_tokens?: number;
    total_thought_tokens?: number;
  };
}

export interface GeminiCreateParams {
  model: string;
  system_instruction: string;
  input: string;
  response_format: { type: "text"; mime_type: "application/json"; schema: Record<string, unknown> };
  generation_config?: { thinking_level?: string; max_output_tokens?: number; temperature?: number };
  store: boolean;
}

/**
 * Response from models.generateContent (fallback API when Interactions API fails).
 */
export interface GeminiGenerateContentResponse {
  text?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
  };
}

export interface GeminiClient {
  interactions: {
    create(
      params: GeminiCreateParams,
      options?: { timeout?: number; maxRetries?: number; fetchOptions?: { signal?: AbortSignal } },
    ): Promise<GeminiInteraction>;
  };
  models?: {
    generateContent(params: {
      model: string;
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      config?: {
        responseMimeType?: string;
        responseJsonSchema?: Record<string, unknown>;
        systemInstruction?: string;
        abortSignal?: AbortSignal;
        maxOutputTokens?: number;
        temperature?: number;
      };
    }): Promise<GeminiGenerateContentResponse>;
  };
}

export class DeadlineError extends Error {
  override name = "DeadlineTimeoutError";
}

/**
 * Call the SDK with a hard deadline. The SDK's own timeout does not cover
 * every phase (a slow response body was observed hanging for minutes), so the
 * request is also aborted via its fetch signal and raced against a timer.
 */
export async function createWithDeadline(client: GeminiClient, params: GeminiCreateParams, timeoutMs: number): Promise<GeminiInteraction> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DeadlineError(`deadline ${timeoutMs}ms exceeded`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      client.interactions.create(params, { timeout: timeoutMs, maxRetries: 0, fetchOptions: { signal: controller.signal } }),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fallback to models.generateContent when Interactions API returns 503 with safety_unavailable.
 * Preserves JSON schema output, timeout, and token usage tracking.
 */
async function generateContentFallback(client: GeminiClient, params: GeminiCreateParams, timeoutMs: number): Promise<GeminiInteraction> {
  if (!client.models?.generateContent) {
    // Keep this recoverable: the interpreter can rotate to another configured model.
    throw Object.assign(new Error("models.generateContent not available for fallback"), { status: 503 });
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DeadlineError(`deadline ${timeoutMs}ms exceeded`));
    }, timeoutMs);
  });

  try {
    const genParams = {
      model: params.model,
      contents: [{ role: "user", parts: [{ text: params.input }] }],
      config: {
        responseMimeType: params.response_format.mime_type,
        responseJsonSchema: params.response_format.schema,
        systemInstruction: params.system_instruction,
        abortSignal: controller.signal,
        ...(params.generation_config?.max_output_tokens ? { maxOutputTokens: params.generation_config.max_output_tokens } : {}),
        ...(params.generation_config?.temperature ? { temperature: params.generation_config.temperature } : {}),
      },
    };

    const response = await Promise.race([
      client.models.generateContent(genParams),
      deadline,
    ]);

    return {
      status: "completed",
      output_text: response.text,
      usage: {
        total_input_tokens: response.usageMetadata?.promptTokenCount,
        total_output_tokens: response.usageMetadata?.candidatesTokenCount,
        total_cached_tokens: response.usageMetadata?.cachedContentTokenCount,
        total_thought_tokens: 0,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call Interactions API with fallback to models.generateContent on 503 safety_unavailable.
 * Uses JSON schema output, an abort signal and token tracking; aborting does not guarantee cancellation of service-side usage.
 */
export async function createWithFallback(client: GeminiClient, params: GeminiCreateParams, timeoutMs: number): Promise<GeminiInteraction> {
  try {
    return await createWithDeadline(client, params, timeoutMs);
  } catch (e) {
    const kind = classifyError(e);
    if (kind === "interactions_unavailable") {
      // Fallback to models.generateContent for Interactions API endpoint failures
      return await generateContentFallback(client, params, timeoutMs);
    }
    throw e;
  }
}

export function usageOf(model: string, i: GeminiInteraction): TokenUsage | null {
  const u = i.usage;
  if (!u) return null;
  return {
    model,
    inputTokens: u.total_input_tokens ?? 0,
    outputTokens: u.total_output_tokens ?? 0,
    cacheReadTokens: u.total_cached_tokens ?? 0,
    cacheWriteTokens: 0,
    thinkingTokens: u.total_thought_tokens ?? 0,
  };
}

export type GeminiErrorKind = "timeout" | "rate_limited" | "auth" | "model_unavailable" | "rejected" | "api" | "interactions_unavailable";

/** Classify SDK errors by HTTP status / name (not all SDK error classes are exported). */
export function classifyError(e: unknown): GeminiErrorKind {
  const err = e as { status?: unknown; statusCode?: unknown; name?: unknown; message?: unknown; code?: unknown };
  const status = typeof err?.status === "number" ? err.status : typeof err?.statusCode === "number" ? err.statusCode : null;
  const name = typeof err?.name === "string" ? err.name : "";
  const message = typeof err?.message === "string" ? err.message : "";
  if (/timeout|abort/i.test(name) || err?.code === "ETIMEDOUT") return "timeout";
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(message)) return "rate_limited";
  // 503 with safety_unavailable indicates Interactions API endpoint issue, not model overload
  if (status === 503 && /safety_unavailable|InternalServerError/i.test(message)) {
    return "interactions_unavailable";
  }
  // 404 (model unknown to this project) and 503 (model temporarily overloaded) are model-specific: try the next model.
  if (status === 404 || status === 503 || /not found|is not supported|not available|high demand|UNAVAILABLE|overloaded/i.test(message)) {
    return "model_unavailable";
  }
  if (status === 401 || status === 403 || /API key|PERMISSION_DENIED/i.test(message)) return "auth";
  // 400 "invalid argument" was observed transiently from one model for a request the
  // same and other models accepted; a genuinely invalid request fails fast on every model.
  if (status === 400) return "rejected";
  return "api";
}

/** Errors that mean "try the next configured free-tier model" (not "give up"). */
export const FALLBACK_ON: readonly GeminiErrorKind[] = ["model_unavailable", "rate_limited", "rejected"];

/**
 * Ordered model list with a short cooldown for models that just returned
 * 503/429/404, so later requests don't wait on an overloaded model. If every
 * model is cooling down, all are tried anyway.
 */
export class ModelRotation {
  private readonly coolUntil = new Map<string, number>();
  constructor(
    private readonly models: readonly string[],
    private readonly cooldownMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}
  order(): string[] {
    const t = this.now();
    const ready = this.models.filter((m) => (this.coolUntil.get(m) ?? 0) <= t);
    return ready.length ? ready : [...this.models];
  }
  coolDown(model: string): void {
    this.coolUntil.set(model, this.now() + this.cooldownMs);
  }
}

/** Free-tier evidence for reporting: whether an error message names a free-tier quota. */
export function mentionsFreeTier(e: unknown): boolean {
  const message = (e as { message?: unknown })?.message;
  return typeof message === "string" && /free.?tier/i.test(message);
}

// Compile-time guarantee that our request shape is accepted by the real SDK type.
type SdkCreateParams = Parameters<GoogleGenAI["interactions"]["create"]>[0];
const _paramsCompatible = (p: GeminiCreateParams): SdkCreateParams => p;
void _paramsCompatible;
