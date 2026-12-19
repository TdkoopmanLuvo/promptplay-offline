import type { ClassifierSignals } from "@/safety/types";
import type { GameSpec } from "@/spec/schema";

/** Provider-independent interfaces. The pipeline depends only on these. */

export interface TokenUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Reasoning tokens, when the provider reports them separately. */
  thinkingTokens?: number;
}

export type InterpretRequest =
  | { mode: "create"; prompt: string; repair?: { previous: unknown; problems: string[] } }
  | { mode: "modify"; current: GameSpec; request: string; repair?: { previous: unknown; problems: string[] } };

export interface InterpretResult {
  /** Parsed JSON from the model; validated by the pipeline, never trusted. */
  raw: unknown;
  usage: TokenUsage | null;
}

export type InterpreterErrorKind =
  | "timeout"
  | "rate_limited"
  | "auth"
  | "model_unavailable"
  | "rejected"
  | "api"
  | "refusal"
  | "max_tokens"
  | "invalid_json"
  | "not_configured";

export class InterpreterError extends Error {
  constructor(
    readonly kind: InterpreterErrorKind,
    readonly usage: TokenUsage | null = null,
  ) {
    super(`interpreter: ${kind}`);
  }
}

/** The AI game developer: natural language → GameSpec envelope (data only). */
export interface GameInterpreter {
  readonly model: string;
  interpret(req: InterpretRequest): Promise<InterpretResult>;
}

export interface ClassifyRequest {
  stage: "prompt" | "spec";
  texts: { path: string; value: string }[];
}

/** Semantic safety classifier. Must never throw: failures become `{ status: "unavailable" }`. */
export interface SafetyClassifier {
  readonly model: string;
  classify(req: ClassifyRequest): Promise<{ signals: ClassifierSignals; usage: TokenUsage | null }>;
}
