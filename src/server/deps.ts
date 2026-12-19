import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { GeminiClient } from "@/ai/gemini";
import { GeminiClassifier } from "@/ai/gemini-classifier";
import { GeminiInterpreter, type ProviderEvents } from "@/ai/gemini-interpreter";
import { OllamaClassifier, OLLAMA_SCHEMA_OPTIONS } from "@/ai/ollama";
import { InterpreterError, type GameInterpreter, type SafetyClassifier } from "@/ai/types";
import { PermissiveLocalAbuseControls } from "@/boundaries/abuse";
import { NoAccountsAgeContext } from "@/boundaries/accounts";
import type { PipelineDeps } from "@/pipeline/run";
import { ConsoleAuditSink, createSafetyPolicy, hashKeyFrom, InMemoryAuditSink, MultiAuditSink, resolveProfile } from "@/safety";
import { serverConfig } from "./config";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { BoostClassifier, BoostInterpreter, boostProbe } from "@/ai/boost";
import { COMPACT_GAME_PROMPT } from "@/ai/luvo/compact-prompt";
import { COIN_DESIGN_PROMPT, COIN_DESIGN_SCHEMA } from "@/ai/luvo/coin-create";
import { SPEED_EDIT_PROMPT } from "@/ai/luvo/speed-edit";
import { EnvelopeSchema } from "@/ai/envelope";
import { CLASSIFIER_SYSTEM_PROMPT, GENERATION_SYSTEM_PROMPT } from "@/ai/prompts";
import { GEMINI_SCHEMA_OPTIONS, toStructuredSchema } from "@/ai/structured-schema";

/** Used when no API key is configured: generation is unavailable and safety fails closed. */
const notConfiguredInterpreter: GameInterpreter = {
  model: "not-configured",
  interpret: async () => {
    throw new InterpreterError("not_configured");
  },
};
const notConfiguredClassifier: SafetyClassifier = {
  model: "not-configured",
  classify: async () => ({ signals: { status: "unavailable" }, usage: null }),
};

/** Records model fallbacks (aggregate only) for dev metrics and the eval report. */
export const providerLog: { fallbacks: { from: string; reason: string; freeTierQuota: boolean }[] } = { fallbacks: [] };
const providerEvents: ProviderEvents = {
  onFallback: (from, reason, freeTierQuota) => {
    providerLog.fallbacks.push({ from, reason, freeTierQuota });
    console.warn(`[promptplay] model ${from} ${reason}${freeTierQuota ? " (free-tier quota)" : ""} — trying next configured model`);
  },
  onError: (model, kind, status) => {
    console.warn(`[promptplay] model ${model} failed: ${kind}${status ? ` (HTTP ${status})` : ""} — not retried`);
  },
};

interface Singletons {
  interpreter: GameInterpreter;
  classifier: SafetyClassifier;
  policy: ReturnType<typeof createSafetyPolicy>;
  audit: InMemoryAuditSink;
  sink: MultiAuditSink;
  abuse: PermissiveLocalAbuseControls;
  maxRepairs: number;
  budgetMs: number;
  attemptTimeoutMs: number;
  /** Rebuild when the AI configuration changes (Next.js dev reloads .env.local without a restart). */
  configFingerprint: string;
}

const g = globalThis as unknown as { __promptplayDeps?: Singletons };

function build(): Singletons {
  const cfg = serverConfig();
  let interpreter = notConfiguredInterpreter;
  let classifier = notConfiguredClassifier;
  if (cfg.provider === "ollama") {
    // Local models: no API key, nothing leaves this machine. An unreachable Ollama server makes
    // the classifier report "unavailable", so the safety layer fails closed before any generation.
    interpreter = new LuvoGameInterpreter(cfg.ollama,fetch,cfg.ollama.promptStyle);
    classifier = new OllamaClassifier(cfg.ollama);
    if (cfg.boost) {
      // Mac boost: the owner's computer (SSH tunnel on loopback) while it answers, these server models otherwise.
      const b = cfg.boost;
      const boostCfg = { ...cfg.ollama, url: b.url, generationModel: b.generationModel, classifierModel: b.classifierModel, planModel: b.classifierModel, coinDesignModel: undefined, arenaDesignModel: undefined, numCtx: b.numCtx, classifierNumCtx: b.classifierNumCtx, classifierNumGpu: b.classifierNumGpu, generationTimeoutMs: b.generationTimeoutMs, classifierTimeoutMs: b.classifierTimeoutMs, keepAlive: b.keepAlive, think: undefined, classifierThink: undefined, promptStyle: "full" as const };
      const probe = boostProbe(b.url, [b.generationModel, b.classifierModel]);
      interpreter = new BoostInterpreter(new LuvoGameInterpreter(boostCfg, fetch, "full"), interpreter, probe);
      classifier = new BoostClassifier(new OllamaClassifier(boostCfg), classifier, probe);
    }
  } else if (cfg.apiKey) {
    // The structural GeminiClient view covers the subset of the SDK we call.
    const client = new GoogleGenAI({ apiKey: cfg.apiKey }) as unknown as GeminiClient;
    interpreter = new GeminiInterpreter(client, cfg.generation, providerEvents);
    classifier = new GeminiClassifier(client, cfg.classifier, providerEvents);
  } else {
    console.warn("[promptplay] GEMINI_API_KEY is not set — game creation is disabled (safety fails closed).");
  }
  const audit = new InMemoryAuditSink();
  const sinks = process.env.NODE_ENV === "development" ? [audit, new ConsoleAuditSink()] : [audit];
  return {
    interpreter,
    classifier,
    policy: createSafetyPolicy({ hashKey: hashKeyFrom(cfg.auditHashKey) }),
    audit,
    sink: new MultiAuditSink(sinks),
    abuse: new PermissiveLocalAbuseControls(),
    maxRepairs: cfg.maxRepairs,
    budgetMs: cfg.pipelineBudgetMs,
    // Worst case for one attempt: generation plus the output classification.
    attemptTimeoutMs:
      cfg.provider === "ollama"
        ? cfg.ollama.generationTimeoutMs + cfg.ollama.classifierTimeoutMs + (cfg.boost ? cfg.boost.generationTimeoutMs + cfg.boost.classifierTimeoutMs : 0)
        : cfg.generation.timeoutMs + cfg.classifier.timeoutMs,
    configFingerprint: fingerprint(cfg),
  };
}

/**
 * Identity of the AI setup: configuration (without the key value, only whether one is set)
 * plus the prompts and schema currently loaded, so dev hot reloads never keep a stale client.
 */
const CODE_VERSION = (() => {
  const src = GENERATION_SYSTEM_PROMPT + COMPACT_GAME_PROMPT + SPEED_EDIT_PROMPT + COIN_DESIGN_PROMPT + JSON.stringify(toStructuredSchema(COIN_DESIGN_SCHEMA, OLLAMA_SCHEMA_OPTIONS)) + CLASSIFIER_SYSTEM_PROMPT + JSON.stringify(toStructuredSchema(EnvelopeSchema, GEMINI_SCHEMA_OPTIONS)) + JSON.stringify(OLLAMA_SCHEMA_OPTIONS);
  let h = 0;
  for (let i = 0; i < src.length; i++) h = (Math.imul(h, 31) + src.charCodeAt(i)) | 0;
  return `${src.length}:${h}`;
})();

function fingerprint(cfg: ReturnType<typeof serverConfig>): string {
  return JSON.stringify({ ...cfg, apiKey: Boolean(cfg.apiKey), code: CODE_VERSION });
}

function singletons(): Singletons {
  const cached = g.__promptplayDeps;
  if (cached && cached.configFingerprint === fingerprint(serverConfig())) return cached;
  return (g.__promptplayDeps = build());
}

/** `actorRef`: pseudonymous tester id from the alpha session ("local" when the gate is off). */
export function pipelineDeps(onProgress: PipelineDeps["onProgress"], actorRef = "local"): PipelineDeps {
  const s = singletons();
  return {
    interpreter: s.interpreter,
    classifier: s.classifier,
    policy: s.policy,
    // v0.1 has no accounts: unknown age ⇒ the most restrictive (CHILD) profile.
    profile: resolveProfile(new NoAccountsAgeContext().current()),
    abuse: s.abuse,
    audit: s.sink,
    actorRef,
    maxRepairs: s.maxRepairs,
    budgetMs: s.budgetMs,
    attemptTimeoutMs: s.attemptTimeoutMs,
    onProgress,
  };
}

export function modelInfo() {
  const s = singletons();
  return { generation: s.interpreter.model, classifier: s.classifier.model };
}
