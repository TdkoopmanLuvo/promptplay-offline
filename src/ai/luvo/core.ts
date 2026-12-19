import "server-only";
import { z } from "zod";

/**
 * Luvo AI v1: Reusable local Ollama core for structured task processing.
 *
 * Provider-neutral TypeScript module for local Ollama /api/chat with:
 * - Injected fetch (testing and control)
 * - Hard timeout and output length limits
 * - Fixed local endpoint
 * - Structured JSON output with parse/validator callback
 * - No silent cloud fallback
 * - No app-, account-, tenant-, or GameSpec-specific imports
 *
 * This is application code and prompt configuration, NOT model training or fine-tuning.
 * Modelfile instructions configure behavior; they do not modify model weights.
 */

export interface LuvoConfig {
  /** Local Ollama endpoint, e.g., "http://127.0.0.1:11434" */
  url: string;
  /** Ollama model identifier, e.g., "qwen2.5:7b" */
  model: string;
  /** Request timeout in milliseconds */
  timeoutMs: number;
  /** Maximum tokens to generate (hard limit on output length) */
  maxOutputTokens: number;
  /** Context window size */
  numCtx: number;
  /** Explicit optional switch for reasoning-capable local models. */
  think?: boolean;
  /** Optional GPU layer count (0 = CPU only); omitted keeps Ollama's default. */
  numGpu?: number;
  /** Optional Ollama keep_alive (e.g. "1m"); omitted keeps Ollama's default. */
  keepAlive?: string;
}

export interface LuvoRequest<T extends z.ZodType> {
  /** System prompt that defines task behavior and output structure */
  system: string;
  /** User message (input data to process) */
  user: string;
  /** Zod schema for validating structured JSON output */
  schema: T;
  /** Temperature (0.0-1.0, lower = more deterministic) */
  temperature?: number;
  /** Optional full provider schema; validation may remain in the application pipeline. */
  format?: Record<string, unknown>;
}

export interface LuvoResponse<T> {
  /** Parsed and validated output matching the provided schema */
  data: T;
  /** Token usage statistics */
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
}

export type LuvoErrorKind =
  | "timeout"
  | "http_error"
  | "invalid_json"
  | "schema_validation_error"
  | "empty_response";

export class LuvoError extends Error {
  constructor(
    readonly kind: LuvoErrorKind,
    message: string,
  ) {
    super(`LuvoError[${kind}]: ${message}`);
  }
}

const ProviderResponseSchema = z.object({
  message: z.object({ content: z.string().optional() }).optional(),
  prompt_eval_count: z.number().int().nonnegative().optional(),
  eval_count: z.number().int().nonnegative().optional(),
  done_reason: z.string().optional(),
});
type Fetch = typeof fetch;

/**
 * Core Luvo AI client for local Ollama inference.
 *
 * Designed for:
 * - Structured task processing (extraction, summarization, classification)
 * - Source-bounded operations (only process provided input, no made-up facts)
 * - No network tools, email sending, or action execution
 * - No shared conversation history or customer data
 *
 * All requests are stateless; task profiles are provided per request.
 */
export class LuvoClient {
  constructor(
    private readonly config: LuvoConfig,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    const endpoint = new URL(config.url);
    if (endpoint.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !["", "/"].includes(endpoint.pathname)) {
      throw new LuvoError("http_error", "Only a local Ollama endpoint is allowed");
    }
    this.config = { ...config, url: endpoint.origin };
    for (const [name, value, max] of [["timeoutMs", config.timeoutMs, 600000], ["maxOutputTokens", config.maxOutputTokens, 8192], ["numCtx", config.numCtx, 32768]] as const) {
      if (!Number.isInteger(value) || value < 1 || value > max) throw new LuvoError("http_error", "Invalid configuration: " + name);
    }
  }

  async execute<T extends z.ZodType>(
    request: LuvoRequest<T>,
  ): Promise<LuvoResponse<z.infer<T>>> {
    if (request.user.length > 20000 || request.system.length > 20000) throw new LuvoError("schema_validation_error", "Input exceeds the configured application boundary");
    const temperature = request.temperature ?? 0.2;
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1) throw new LuvoError("schema_validation_error", "Temperature must be between zero and one");

    // Convert Zod schema to JSON Schema for Ollama structured output
    const jsonSchema = request.format ?? zodToJsonSchema(request.schema);

    const startedAt = performance.now();
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.url}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(this.config.timeoutMs),
        body: JSON.stringify({
          model: this.config.model,
          stream: false,
          ...(this.config.think === undefined ? {} : { think: this.config.think }),
          ...(this.config.keepAlive ? { keep_alive: this.config.keepAlive } : {}),
          format: jsonSchema,
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.user },
          ],
          options: {
            temperature,
            num_ctx: this.config.numCtx,
            num_predict: this.config.maxOutputTokens,
            ...(this.config.numGpu === undefined ? {} : { num_gpu: this.config.numGpu }),
          },
        }),
      });
    } catch (e) {
      const name = (e as { name?: string })?.name ?? "";
      if (/timeout|abort/i.test(name)) {
        throw new LuvoError("timeout", `Request timed out after ${this.config.timeoutMs}ms`);
      }
      throw new LuvoError("http_error", "Local model request failed");
    }

    if (!response.ok) {
      throw new LuvoError("http_error", `HTTP ${response.status}: ${response.statusText}`);
    }

    // Headers and body share one time budget, rather than restarting it after fetch.
    const remainingMs = Math.ceil(this.config.timeoutMs - (performance.now() - startedAt));
    if (remainingMs <= 0) {
      void response.body?.cancel().catch(() => {});
      throw new LuvoError("timeout", "Request deadline exceeded");
    }
    const provider = ProviderResponseSchema.safeParse(await boundedJson(response, Math.min(remainingMs, this.config.timeoutMs)));
    if (!provider.success) throw new LuvoError("invalid_json", "Invalid provider response structure");
    const json = provider.data;
    if (json.done_reason === "length") throw new LuvoError("invalid_json", "Model output reached its token limit");

    const content = json.message?.content ?? "";
    if (typeof content !== "string") throw new LuvoError("invalid_json", "Model content must be a string");
    if (!content.trim()) {
      throw new LuvoError("empty_response", "Model returned empty response");
    }

    // Parse JSON output
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      throw new LuvoError("invalid_json", "Model returned invalid JSON");
    }

    // Validate against schema
    const validation = request.schema.safeParse(parsed);
    if (!validation.success) {
      throw new LuvoError(
        "schema_validation_error",
        `Output does not match schema`,
      );
    }

    return {
      data: validation.data,
      usage: {
        inputTokens: json.prompt_eval_count ?? 0,
        outputTokens: json.eval_count ?? 0,
      },
    };
  }
}

/**
 * Minimal Zod to JSON Schema converter for Ollama structured output.
 * Preserves bounds and unions needed for llama.cpp grammar enforcement.
 */
function zodToJsonSchema(schema: z.ZodType): unknown {
  return z.toJSONSchema(schema, { target: "draft-7" });
}

async function boundedJson(response: Response, timeoutMs: number): Promise<unknown> {
  if (!response.body) throw new LuvoError("empty_response", "No response body");
  const reader = response.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let size = 0;
  const chunks: Uint8Array[] = [];
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new LuvoError("timeout", "Response body timed out"));
      void reader.cancel().catch(() => {});
    }, timeoutMs);
  });
  try {
    while (true) {
      const part = await Promise.race([reader.read(), deadline]);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 262144) {
        void reader.cancel().catch(() => {});
        throw new LuvoError("schema_validation_error", "Response body too large");
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    try { return JSON.parse(new TextDecoder().decode(bytes)); }
    catch { throw new LuvoError("invalid_json", "Invalid provider response"); }
  } catch (error) {
    if (error instanceof LuvoError) throw error;
    const name = (error as { name?: string })?.name ?? "";
    if (/timeout|abort/i.test(name)) throw new LuvoError("timeout", "Response body timed out");
    throw new LuvoError("http_error", "Local model response interrupted");
  } finally { clearTimeout(timer); reader.releaseLock(); }
}
