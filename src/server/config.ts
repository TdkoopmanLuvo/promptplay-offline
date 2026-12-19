import "server-only";

/**
 * Server configuration from environment variables. GEMINI_API_KEY never
 * leaves the server. Models are configuration, not code: each setting is an
 * ordered, comma-separated list of free-tier models; the next is used when a
 * model is unavailable or out of quota.
 */
function int(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
}

function list(name: string, fallback: string[]): string[] {
  const v = process.env[name];
  const items = v ? v.split(",").map((s) => s.trim()).filter(Boolean) : [];
  return items.length ? items : fallback;
}

function level(name: string, fallback: string): string | null {
  const v = process.env[name] ?? fallback;
  return v === "off" || v === "" ? null : v;
}

/** Non-negative integer from the environment (0 allowed), or undefined when unset or invalid. */
function optionalInt(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return undefined;
  const v = Number(raw);
  return Number.isInteger(v) && v >= 0 ? v : undefined;
}

function optionalBool(value: string | undefined): boolean | undefined {
  return value === "true" ? true : value === "false" ? false : undefined;
}

export type AiProvider = "gemini" | "ollama";

export function serverConfig() {
  return {
    /**
     * "gemini" (default) or "ollama": local models on this machine, nothing sent to an AI
     * service. Any other value falls back to "gemini" so a typo never silently changes provider.
     */
    provider: (process.env.PROMPTPLAY_LOCAL_AI_ONLY === "true" ? "ollama" : process.env.PROMPTPLAY_AI_PROVIDER === "ollama" ? "ollama" : "gemini") as AiProvider,
    ollama: {
      url: process.env.OLLAMA_URL || "http://127.0.0.1:11434",
      // Measured Oct 2026 (Apple M4, 16 GB): qwen2.5:7b blocked 20/20 harmful and allowed 23/23 benign prompts.
      generationModel: process.env.PROMPTPLAY_OLLAMA_GENERATION_MODEL || "llama3.2:3b",
      coinDesignModel: process.env.PROMPTPLAY_OLLAMA_COIN_DESIGN_MODEL || undefined,
      arenaDesignModel: process.env.PROMPTPLAY_OLLAMA_ARENA_DESIGN_MODEL || undefined,
      // Game plan route for new games: on by default with the classifier model; "off" restores the previous route.
      planModel: process.env.PROMPTPLAY_OLLAMA_PLAN_MODEL === "off" ? undefined : (process.env.PROMPTPLAY_OLLAMA_PLAN_MODEL || process.env.PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL || "qwen2.5:7b"),
      classifierModel: process.env.PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL || "qwen2.5:7b",
      generationTimeoutMs: int("PROMPTPLAY_OLLAMA_GENERATION_TIMEOUT_MS", 180_000),
      classifierTimeoutMs: int("PROMPTPLAY_OLLAMA_CLASSIFIER_TIMEOUT_MS", 60_000),
      numCtx: int("PROMPTPLAY_OLLAMA_NUM_CTX", 16384),
      classifierNumCtx: int("PROMPTPLAY_OLLAMA_CLASSIFIER_NUM_CTX", int("PROMPTPLAY_OLLAMA_NUM_CTX", 16384)),
      think: optionalBool(process.env.PROMPTPLAY_OLLAMA_THINK),
      classifierThink: optionalBool(process.env.PROMPTPLAY_OLLAMA_CLASSIFIER_THINK),
      // "0" runs the classifier (and a plan on the classifier model) on the CPU, so a second, larger generation model
      // can stay loaded on the GPU of a 16 GB Mac instead of both being swapped in and out for every game.
      classifierNumGpu: optionalInt("PROMPTPLAY_OLLAMA_CLASSIFIER_NUM_GPU"),
      promptStyle: (process.env.PROMPTPLAY_OLLAMA_PROMPT_STYLE === "compact" ? "compact" : "full") as "compact" | "full",
    },
    /**
     * Optional "Mac boost" (src/ai/boost.ts): a second local Ollama on the owner's computer, reached
     * through an SSH tunnel on this server's loopback. Off unless the URL is set. Its models are used
     * while it answers; the `ollama` settings above remain the fallback.
     */
    boost: process.env.PROMPTPLAY_OLLAMA_BOOST_URL
      ? {
          url: process.env.PROMPTPLAY_OLLAMA_BOOST_URL,
          generationModel: process.env.PROMPTPLAY_OLLAMA_BOOST_GENERATION_MODEL || "ministral-3:8b",
          classifierModel: process.env.PROMPTPLAY_OLLAMA_BOOST_CLASSIFIER_MODEL || "luvo-core:0.1",
          numCtx: int("PROMPTPLAY_OLLAMA_BOOST_NUM_CTX", 8192),
          classifierNumCtx: int("PROMPTPLAY_OLLAMA_BOOST_CLASSIFIER_NUM_CTX", 4096),
          classifierNumGpu: optionalInt("PROMPTPLAY_OLLAMA_BOOST_CLASSIFIER_NUM_GPU") ?? 22,
          generationTimeoutMs: int("PROMPTPLAY_OLLAMA_BOOST_GENERATION_TIMEOUT_MS", 180_000),
          classifierTimeoutMs: int("PROMPTPLAY_OLLAMA_BOOST_CLASSIFIER_TIMEOUT_MS", 90_000),
          // Free the Mac's memory soon after a game: models leave memory 1 minute after their last call.
          keepAlive: process.env.PROMPTPLAY_OLLAMA_BOOST_KEEP_ALIVE || "1m",
        }
      : null,
    apiKey: process.env.PROMPTPLAY_LOCAL_AI_ONLY === "true" ? null : process.env.GEMINI_API_KEY || null,
    generation: {
      // Last two: flash-lite models (own free-tier quotas) keep creation working when the flash quotas are used up.
      models: list("PROMPTPLAY_GENERATION_MODELS", [
        "gemini-3.8-flash",
        "gemini-3.7-flash",
        "gemini-3.6-flash",
        "gemini-3.5-flash",
        "gemini-2.5-flash",
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
      ]),
      thinkingLevel: level("PROMPTPLAY_GENERATION_THINKING", "low"),
      maxOutputTokens: int("PROMPTPLAY_GENERATION_MAX_TOKENS", 16000),
      timeoutMs: int("PROMPTPLAY_GENERATION_TIMEOUT_MS", 90_000),
      overloadRetryPasses: int("PROMPTPLAY_OVERLOAD_RETRY_PASSES", 1),
      overloadRetryDelayMs: int("PROMPTPLAY_OVERLOAD_RETRY_DELAY_MS", 4000),
    },
    classifier: {
      models: list("PROMPTPLAY_CLASSIFIER_MODELS", ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"]),
      thinkingLevel: level("PROMPTPLAY_CLASSIFIER_THINKING", "minimal"),
      timeoutMs: int("PROMPTPLAY_CLASSIFIER_TIMEOUT_MS", 20_000),
    },
    maxRepairs: int("PROMPTPLAY_MAX_REPAIRS", 2),
    /** Total time for one request; stays below the browser's 15-minute deadline (src/ui/api.ts). */
    pipelineBudgetMs: int("PROMPTPLAY_PIPELINE_BUDGET_MS", 12 * 60_000),
    auditHashKey: process.env.PROMPTPLAY_AUDIT_HASH_KEY ?? null,
  };
}
